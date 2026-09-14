// Data access for the links collection. buildQuery is kept pure and exported
// separately so the filter logic can be tested without a database.

const { ObjectId } = require('mongodb');
const { getLinks } = require('./mongodb');
const { normalizeUrl, domainOf, faviconFor, extractUrls } = require('./url');
const { CATEGORIES, ZODIAC } = require('./categories');

const PAGE_SIZE = 100;
const MAX_LIMIT = 1000;

// The list view never renders these, but `excerpt` alone runs to 3KB a row —
// 300KB of dead weight per page over the wire. `fullText` can run to 20KB, so
// it is excluded the same way; the bank tab fetches one document's full text
// at a time through a dedicated route instead. Filtering happens in Mongo, so
// dropping them here costs the client nothing. `hasFullText` stays — it is a
// boolean, and the bank needs it to know which rows already have a copy.
const LIST_PROJECTION = { excerpt: 0, description: 0, fullText: 0 };

// Whitelisted so a query string can never inject an arbitrary sort.
const SORTS = {
  latest: { createdAt: -1 },
  oldest: { createdAt: 1 },
  title: { title: 1, createdAt: -1 },
};

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Build a Mongo filter from the sidebar/search state. Filters stack: category
 * AND sign AND search text.
 *
 * Search is a case-insensitive substring regex rather than a $text index.
 * A text index only matches whole stemmed words, so "clau" would not find
 * "Claude" — for a personal collection, substring matching is far more useful
 * than the index scan it costs.
 */
function buildQuery({ category, zodiac, q, favorite, readLater } = {}) {
  const filter = {};

  if (category && CATEGORIES.includes(category)) filter.category = category;
  if (zodiac && ZODIAC.includes(zodiac)) filter.zodiac = zodiac;

  // Only ever filter *for* a flag — "not favorited" is not a view anyone wants.
  if (favorite === true || favorite === 'true') filter.favorite = true;
  if (readLater === true || readLater === 'true') filter.readLater = true;

  const search = typeof q === 'string' ? q.trim() : '';
  if (search) {
    const re = new RegExp(escapeRegex(search), 'i');
    filter.$or = [
      { title: re },
      { summary: re },
      { url: re },
      { description: re },
      { digest: re }, // the model's longer read of the page
      { note: re }, // your own words about why you kept it
      { excerpt: re }, // the page's own prose
      { fullText: re }, // the full reference copy, where you fetched one
    ];
  }

  return filter;
}

function serialize(doc) {
  return { ...doc, _id: String(doc._id) };
}

/**
 * Fetch a page of links, plus the total matching the same filter.
 *
 * Takes `limit` rather than a page number so the client can re-request
 * everything it has already shown in one call. That keeps the list consistent
 * with the background poll — paging by offset would duplicate or skip rows
 * whenever a new link arrived between requests.
 *
 * @returns {{links: Array, total: number}}
 */
async function listLinks(params = {}) {
  const links = await getLinks();
  const filter = buildQuery(params);

  const requested = Number(params.limit) || PAGE_SIZE;
  const limit = Math.min(Math.max(1, requested), MAX_LIMIT);

  // A-Z has to sort on what the row actually displays. Sorting the raw `title`
  // puts every untitled link first — they hold '' — and those rows then render
  // their URL, so the list looks unsorted. Falling back to the URL matches
  // what the eye sees.
  const cursor =
    params.sort === 'title'
      ? links.aggregate([
          { $match: filter },
          {
            $addFields: {
              _label: {
                $cond: [{ $in: ['$title', ['', null]] }, '$url', { $toLower: '$title' }],
              },
            },
          },
          { $sort: { _label: 1 } },
          { $limit: limit },
          { $project: { ...LIST_PROJECTION, _label: 0 } },
        ])
      : links
          .find(filter, { projection: LIST_PROJECTION })
          .sort(SORTS[params.sort] || SORTS.latest)
          .limit(limit);

  const [docs, total] = await Promise.all([cursor.toArray(), links.countDocuments(filter)]);

  return { links: docs.map(serialize), total };
}

/**
 * Save a paste blob. Re-pasting a known URL bumps it to the top of the list
 * instead of creating a duplicate row.
 *
 * @returns {{added: number, bumped: number, invalid: number}}
 */
async function addLinks(text) {
  const links = await getLinks();
  const urls = extractUrls(text);

  if (urls.length === 0) return { added: 0, bumped: 0, invalid: 0 };

  const now = new Date();
  const existing = await links
    .find({ url: { $in: urls } }, { projection: { url: 1 } })
    .toArray();
  const known = new Set(existing.map((d) => d.url));

  const fresh = urls.filter((u) => !known.has(u));
  const bumped = urls.filter((u) => known.has(u));

  if (fresh.length) {
    await links.insertMany(
      fresh.map((url) => ({
        url,
        domain: domainOf(url),
        favicon: faviconFor(url),
        status: 'pending',
        title: '',
        description: '',
        category: null,
        zodiac: [],
        summary: '',
        manualCategory: false,
        favorite: false,
        readLater: false,
        digest: '',
        note: '',
        excerpt: '',
        fullText: '',
        hasFullText: false,
        fullTextFetchedAt: null,
        error: null,
        attempts: 0,
        createdAt: now,
        categorizedAt: null,
      })),
      { ordered: false },
    );
  }

  if (bumped.length) {
    await links.updateMany({ url: { $in: bumped } }, { $set: { createdAt: now } });
  }

  return { added: fresh.length, bumped: bumped.length, invalid: 0 };
}

async function deleteLink(id) {
  if (!ObjectId.isValid(id)) return false;
  const links = await getLinks();
  const res = await links.deleteOne({ _id: new ObjectId(id) });
  return res.deletedCount === 1;
}

/**
 * Manual override. Sets manualCategory so the worker never overwrites a
 * decision made by hand.
 */
async function setCategory(id, category) {
  if (!ObjectId.isValid(id) || !CATEGORIES.includes(category)) return null;

  const links = await getLinks();
  const res = await links.findOneAndUpdate(
    { _id: new ObjectId(id) },
    {
      $set: {
        category,
        manualCategory: true,
        status: 'done',
        error: null,
        categorizedAt: new Date(),
      },
    },
    { returnDocument: 'after' },
  );

  return res ? serialize(res) : null;
}

const MAX_NOTE = 2000;

/**
 * Your own note on a link — why you kept it, what to do with it. Never touched
 * by the worker, so it survives every re-categorization.
 */
async function setNote(id, note) {
  if (!ObjectId.isValid(id) || typeof note !== 'string') return null;

  const links = await getLinks();
  const res = await links.findOneAndUpdate(
    { _id: new ObjectId(id) },
    { $set: { note: note.trim().slice(0, MAX_NOTE) } },
    { returnDocument: 'after' },
  );

  return res ? serialize(res) : null;
}

/**
 * Toggle one of the user-owned flags. Separate from setCategory because the
 * worker must never touch these — they are your marks, not the model's.
 */
async function setFlag(id, field, value) {
  if (!ObjectId.isValid(id) || !['favorite', 'readLater'].includes(field)) return null;

  const links = await getLinks();
  const res = await links.findOneAndUpdate(
    { _id: new ObjectId(id) },
    { $set: { [field]: Boolean(value) } },
    { returnDocument: 'after' },
  );

  return res ? serialize(res) : null;
}

/**
 * Store the full article text for the reference bank. Called on demand from
 * the browser, not by the worker — this is a plain HTTP fetch with no model
 * involved, so it costs nothing and needs no CLI or API key.
 */
async function setFullText(id, fullText) {
  if (!ObjectId.isValid(id) || typeof fullText !== 'string') return null;

  const links = await getLinks();
  const res = await links.findOneAndUpdate(
    { _id: new ObjectId(id) },
    {
      $set: {
        fullText,
        hasFullText: fullText.length > 0,
        fullTextFetchedAt: new Date(),
      },
    },
    { returnDocument: 'after' },
  );

  return res ? serialize(res) : null;
}

/** The one-time full read for a single link, deliberately outside LIST_PROJECTION. */
async function getFullText(id) {
  if (!ObjectId.isValid(id)) return null;

  const links = await getLinks();
  const doc = await links.findOne(
    { _id: new ObjectId(id) },
    { projection: { fullText: 1, url: 1, title: 1, fullTextFetchedAt: 1 } },
  );

  return doc ? serialize(doc) : null;
}

/** Send a link back to the worker. Clears any prior failure. */
async function requeue(id) {
  if (!ObjectId.isValid(id)) return null;

  const links = await getLinks();
  const res = await links.findOneAndUpdate(
    { _id: new ObjectId(id) },
    { $set: { status: 'pending', error: null, attempts: 0, manualCategory: false } },
    { returnDocument: 'after' },
  );

  return res ? serialize(res) : null;
}

/**
 * Everything the sidebar, the stat cards and the poll loop need, in one round
 * trip. Called on every refresh, so it stays a single batch of counts rather
 * than a scan.
 */
async function getStats() {
  const links = await getLinks();
  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

  const [byCategory, bySign, pending, total, favorites, readLater, thisWeek, newest] =
    await Promise.all([
      links.aggregate([{ $group: { _id: '$category', n: { $sum: 1 } } }]).toArray(),
      links
        .aggregate([{ $unwind: '$zodiac' }, { $group: { _id: '$zodiac', n: { $sum: 1 } } }])
        .toArray(),
      // 'working' counts as pending too: a link claimed by a worker that then
      // died is still waiting, and reporting only 'pending' made 167 of them
      // invisible in the UI while the stale sweep had not yet run.
      links.countDocuments({ status: { $in: ['pending', 'working'] } }),
      links.estimatedDocumentCount(),
      links.countDocuments({ favorite: true }),
      links.countDocuments({ readLater: true }),
      links.countDocuments({ createdAt: { $gte: weekAgo } }),
      links.find({}, { projection: { createdAt: 1, domain: 1 } }).sort({ createdAt: -1 }).limit(1).toArray(),
    ]);

  const categories = {};
  for (const row of byCategory) if (row._id) categories[row._id] = row.n;

  const zodiac = {};
  for (const row of bySign) if (row._id) zodiac[row._id] = row.n;

  return {
    categories,
    zodiac,
    pending,
    total,
    favorites,
    readLater,
    thisWeek,
    categoriesUsed: Object.keys(categories).length,
    lastAdded: newest[0] ? { at: newest[0].createdAt, domain: newest[0].domain } : null,
  };
}

module.exports = {
  buildQuery,
  listLinks,
  addLinks,
  deleteLink,
  setCategory,
  setNote,
  setFlag,
  setFullText,
  getFullText,
  requeue,
  getStats,
  PAGE_SIZE,
};
