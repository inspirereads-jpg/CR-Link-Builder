// Duplicate detection. Pure functions — no DB, no network — so every rule can
// be tested against the awkward real-world cases that motivated it.
//
// Calibrated against real data: across 227 saved links the only "duplicate"
// signals that held up were URL-shaped. Identical page text (16 GitHub pages
// share the same boilerplate opening) and identical model summaries (every
// Instagram post reads the same) were pure noise, and 28 links share the bare
// titles "Instagram" and "Threads". So content signals are used sparingly and
// only behind a frequency guard.

// Params that name a click or a share, never a page. Two URLs differing only
// by these are the same page.
const TRACKING = [
  /^utm_/i,
  /^fbclid$/i,
  /^gclid$/i,
  /^msclkid$/i,
  /^mc_(cid|eid)$/i,
  /^igsh$/i,
  /^igsi$/i,
  /^igshid$/i,
  /^img_index$/i, // which slide of a carousel — same post
  /^si$/i,
  /^feature$/i,
  /^ref$/i,
  /^ref_src$/i,
  /^ref_url$/i,
  /^_hs(enc|mi)$/i,
  /^yclid$/i,
  /^twclid$/i,
  /^ttclid$/i,
  /^mkt_tok$/i,
  /^amp$/i,
  /^outputtype$/i,
];

const PREFIX_SUBDOMAIN = /^(www|m|mobile|amp)\./;
const INDEX_FILE = /\/(index|default)\.(html?|php|aspx?)$/i;
const AMP_SEGMENT = /\/amp\/?$/i;

// Only hosts whose paths are documented as case-insensitive. Instagram and
// YouTube ids are case-sensitive — lowercasing them would merge different
// posts — so this must stay an allowlist, never a blanket lowercase.
const CASE_INSENSITIVE_PATH_HOSTS = new Set(['github.com', 'gitlab.com', 'bitbucket.org']);

function cleanPath(path) {
  return path.replace(INDEX_FILE, '').replace(AMP_SEGMENT, '').replace(/\/+$/, '');
}

/**
 * A key that is equal for two URLs pointing at the same page, even when the
 * URLs themselves differ. Stronger than normalizeUrl, which only strips
 * tracking and trailing slashes — this also folds host aliases, platform id
 * forms, casing on the hosts where that is safe, and AMP/index variants.
 *
 * Returns null for anything that isn't an http(s) URL.
 */
function dedupeKey(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;

  let u;
  try {
    u = new URL(/^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;

  let host = u.hostname.toLowerCase();
  while (PREFIX_SUBDOMAIN.test(host)) host = host.replace(PREFIX_SUBDOMAIN, '');
  if (host === 'twitter.com') host = 'x.com';
  if (host === 'threads.net') host = 'threads.com';

  const path = u.pathname;

  // YouTube: one video, many URL shapes. Everything but the video id is
  // presentation (start time, playlist context, share tracking).
  if (host === 'youtu.be') {
    const id = path.split('/').filter(Boolean)[0];
    if (id) return `youtube.com/watch?v=${id}`;
  }
  if (host === 'youtube.com') {
    const embedded = path.match(/^\/(?:shorts|embed|live|v)\/([\w-]{6,})/i);
    const id = u.searchParams.get('v') || (embedded && embedded[1]);
    if (id) return `youtube.com/watch?v=${id}`;
  }

  // Instagram: the shortcode identifies the post whether it arrives under
  // /p/, /reel/ or /tv/, with or without a username, and with any share query.
  if (host === 'instagram.com') {
    const post = path.match(/^\/(?:[\w.]+\/)?(?:p|reel|reels|tv)\/([\w-]+)/i);
    if (post) return `instagram.com/p/${post[1]}`;
    return `instagram.com${cleanPath(path).toLowerCase()}`; // usernames are case-insensitive
  }

  // X / Twitter: the status id is globally unique; the handle and every query
  // param (s=, t=) is noise.
  if (host === 'x.com') {
    const status = path.match(/^\/[\w]+\/status(?:es)?\/(\d+)/i);
    if (status) return `x.com/status/${status[1]}`;
    return `x.com${cleanPath(path).toLowerCase()}`;
  }

  // Threads: post permalinks carry a stable shortcode. Share links (/share/…)
  // are opaque tokens that cannot be mapped to a post without fetching them.
  if (host === 'threads.com') {
    const post = path.match(/^\/@[\w.]+\/post\/([\w-]+)/i);
    if (post) return `threads.com/post/${post[1]}`;
    return `threads.com${cleanPath(path)}`;
  }

  let p = cleanPath(path);
  if (CASE_INSENSITIVE_PATH_HOSTS.has(host)) p = p.toLowerCase().replace(/\.git$/, '');

  const kept = [...u.searchParams.entries()]
    .filter(([name]) => !TRACKING.some((re) => re.test(name)))
    .sort(([a, av], [b, bv]) => (a === b ? av.localeCompare(bv) : a.localeCompare(b)));

  const query = kept.length ? `?${new URLSearchParams(kept).toString()}` : '';
  const port = u.port ? `:${u.port}` : '';

  return `${host}${port}${p}${query}`;
}

/**
 * The canonical URL a page declares for itself, reduced to a dedupe key — or
 * null when it should not count as evidence.
 *
 * A canonical that resolves to the site root while the page itself lives
 * deeper is a broken-template signature (many sites point every page at "/"),
 * so it is dropped rather than allowed to merge unrelated pages.
 */
function canonicalKeyFor(pageUrl, canonicalUrl) {
  const own = dedupeKey(pageUrl);
  const canonical = dedupeKey(canonicalUrl);
  if (!own || !canonical || own === canonical) return null;

  const isRoot = (key) => !key.includes('/');
  if (isRoot(canonical) && !isRoot(own)) return null;

  return canonical;
}

/**
 * A comparable form of a page title. Trailing " | Site" style suffixes are
 * dropped so the same article under two site names still matches.
 */
function titleKey(title) {
  if (typeof title !== 'string') return '';

  const head = title.replace(/\s+[|–—·-]\s+[^|–—·-]{2,40}$/, '');
  return head
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

const MIN_TITLE_TOKENS = 4;

/**
 * A title or canonical shared by this many links is site furniture, not
 * evidence of duplication ("Instagram" appears on 21 of 227 saved links).
 */
const GENERIC_THRESHOLD = 4;

/**
 * Decide which incoming URLs are genuinely new.
 *
 * `existing` is the stored docs whose url or dedupeKey matched any incoming
 * URL. Returns the URLs to insert, and the ids of stored links that a new
 * save collided with — so a re-save under a different URL form bumps the
 * original instead of creating a second row.
 */
function planAdd(urls, existing) {
  const seen = new Set();
  const unique = [];

  for (const url of urls) {
    const key = dedupeKey(url) || url;
    if (seen.has(key)) continue; // same page twice in one paste
    seen.add(key);
    unique.push({ url, key });
  }

  const knownUrls = new Set(existing.map((d) => d.url));
  const knownKeys = new Set(existing.map((d) => d.dedupeKey).filter(Boolean));

  const fresh = unique.filter((u) => !knownUrls.has(u.url) && !knownKeys.has(u.key));

  const matchedIds = existing
    .filter((d) => unique.some((u) => u.url === d.url || (d.dedupeKey && d.dedupeKey === u.key)))
    .map((d) => d._id);

  return { fresh, matchedIds, collapsed: urls.length - unique.length };
}

class DisjointSet {
  constructor() {
    this.parent = new Map();
  }

  find(x) {
    if (!this.parent.has(x)) this.parent.set(x, x);
    let root = x;
    while (this.parent.get(root) !== root) root = this.parent.get(root);
    while (this.parent.get(x) !== root) {
      const next = this.parent.get(x);
      this.parent.set(x, root);
      x = next;
    }
    return root;
  }

  union(a, b) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(rb, ra);
  }
}

function pairId(a, b) {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

/**
 * Group stored links that look like the same thing.
 *
 * Evidence, strongest first:
 *   same-page  — identical dedupeKey (URLs differ only in presentation)
 *   canonical  — the page declares another link's URL as its own canonical
 *   same-title — a specific, unshared-by-many title (low confidence)
 *
 * Pairs the user has already dismissed (`notDupOf`) are never re-proposed.
 */
function groupDuplicates(docs) {
  const id = (d) => String(d._id);
  const keyOf = (d) => d.dedupeKey || dedupeKey(d.url);

  const dismissed = new Set();
  for (const d of docs) {
    for (const other of d.notDupOf || []) dismissed.add(pairId(id(d), String(other)));
  }

  // pairId -> Set of reasons
  const pairs = new Map();
  const addPair = (a, b, reason) => {
    const pid = pairId(id(a), id(b));
    if (id(a) === id(b) || dismissed.has(pid)) return;
    if (!pairs.has(pid)) pairs.set(pid, { a: id(a), b: id(b), reasons: new Set() });
    pairs.get(pid).reasons.add(reason);
  };
  const addAll = (members, reason) => {
    for (let i = 0; i < members.length; i++) {
      for (let j = i + 1; j < members.length; j++) addPair(members[i], members[j], reason);
    }
  };

  // same-page
  const byKey = new Map();
  for (const d of docs) {
    const k = keyOf(d);
    if (!k) continue;
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(d);
  }
  for (const members of byKey.values()) if (members.length > 1) addAll(members, 'same-page');

  // canonical: a page pointing at another saved page's URL (or two pages
  // pointing at the same one). A bucket is only trusted when it has at least
  // one canonical member and stays small — a huge one is a broken template.
  const byCanon = new Map();
  const push = (k, d, via) => {
    if (!byCanon.has(k)) byCanon.set(k, []);
    byCanon.get(k).push({ d, via });
  };
  for (const d of docs) {
    if (d.canonicalKey) push(d.canonicalKey, d, 'canonical');
    const own = keyOf(d);
    if (own) push(own, d, 'self');
  }
  for (const members of byCanon.values()) {
    const distinct = [...new Map(members.map((m) => [id(m.d), m.d])).values()];
    const hasCanonical = members.some((m) => m.via === 'canonical');
    if (hasCanonical && distinct.length > 1 && distinct.length < GENERIC_THRESHOLD) {
      addAll(distinct, 'canonical');
    }
  }

  // same-title: specific titles only, and never ones shared by many links
  const byTitle = new Map();
  for (const d of docs) {
    const t = titleKey(d.title);
    if (t.split(' ').length < MIN_TITLE_TOKENS) continue;
    if (!byTitle.has(t)) byTitle.set(t, []);
    byTitle.get(t).push(d);
  }
  for (const members of byTitle.values()) {
    if (members.length > 1 && members.length < GENERIC_THRESHOLD) addAll(members, 'same-title');
  }

  // Merge overlapping pairs into groups.
  const sets = new DisjointSet();
  for (const p of pairs.values()) sets.union(p.a, p.b);

  const groups = new Map();
  for (const p of pairs.values()) {
    const root = sets.find(p.a);
    if (!groups.has(root)) groups.set(root, { ids: new Set(), reasons: new Set() });
    const g = groups.get(root);
    g.ids.add(p.a);
    g.ids.add(p.b);
    for (const r of p.reasons) g.reasons.add(r);
  }

  const order = { 'same-page': 0, canonical: 1, 'same-title': 2 };

  return [...groups.values()]
    .map((g) => {
      const reasons = [...g.reasons].sort((a, b) => order[a] - order[b]);
      return {
        ids: [...g.ids],
        reasons,
        confidence: reasons.every((r) => r === 'same-title') ? 'low' : 'high',
      };
    })
    .sort(
      (a, b) =>
        (a.confidence === b.confidence ? 0 : a.confidence === 'high' ? -1 : 1) ||
        b.ids.length - a.ids.length,
    );
}

/**
 * Which copy to keep: the one carrying the most of your own effort. A note
 * you wrote outweighs a favorite, which outweighs anything the machine
 * produced; ties go to the older save.
 */
function pickKeeper(docs) {
  const score = (d) =>
    (d.note ? 8 : 0) +
    (d.favorite ? 4 : 0) +
    (d.readLater ? 2 : 0) +
    (d.manualCategory ? 2 : 0) +
    (d.hasFullText ? 1 : 0) +
    (d.digest ? 1 : 0) +
    (d.status === 'done' ? 1 : 0);

  return [...docs].sort(
    (a, b) => score(b) - score(a) || new Date(a.createdAt) - new Date(b.createdAt),
  )[0];
}

/**
 * The fields to write onto the kept link so that merging loses nothing you
 * did. Only returns what actually changes.
 */
function mergeFields(keeper, others) {
  const all = [keeper, ...others];
  const set = {};

  if (!keeper.favorite && others.some((o) => o.favorite)) set.favorite = true;
  if (!keeper.readLater && others.some((o) => o.readLater)) set.readLater = true;

  const notes = [...new Set(all.map((d) => (d.note || '').trim()).filter(Boolean))];
  const joined = notes.join('\n\n');
  if (joined !== (keeper.note || '').trim()) set.note = joined.slice(0, 2000);

  const zodiac = [...new Set(all.flatMap((d) => d.zodiac || []))];
  if (zodiac.length !== (keeper.zodiac || []).length) set.zodiac = zodiac;

  if (!keeper.title) {
    const titled = others.find((o) => o.title);
    if (titled) set.title = titled.title;
  }

  if (!keeper.digest) {
    const digest = others.map((o) => o.digest).filter(Boolean).sort((a, b) => b.length - a.length)[0];
    if (digest) set.digest = digest;
  }

  if (!keeper.fullText) {
    const withText = others.find((o) => o.fullText);
    if (withText) {
      set.fullText = withText.fullText;
      set.hasFullText = true;
      set.fullTextFetchedAt = withText.fullTextFetchedAt || new Date();
    }
  }

  // A category you set by hand beats one the model guessed.
  if (!keeper.manualCategory) {
    const manual = others.find((o) => o.manualCategory && o.category);
    if (manual) {
      set.category = manual.category;
      set.manualCategory = true;
    }
  }

  return set;
}

module.exports = {
  dedupeKey,
  canonicalKeyFor,
  titleKey,
  planAdd,
  groupDuplicates,
  pickKeeper,
  mergeFields,
  GENERIC_THRESHOLD,
};
