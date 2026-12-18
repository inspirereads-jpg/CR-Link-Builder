// Scanned documents: validation, filtering, totals, calendar and CSV output.
// The pure parts (everything except the functions that take a collection) are
// exported separately so they can be tested without a database.

const { ObjectId } = require('mongodb');
const { DOC_CATEGORIES } = require('./receipt');

const DOC_TYPES = ['invoice', 'receipt', 'bill', 'other'];

const MAX_IMAGE_CHARS = 1_500_000; // base64 text, roughly a 1.1MB image
const MAX_RAW_TEXT = 20_000;
const DUE_SOON_DAYS = 7;

// ---------- validation ----------

function isDateString(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

/**
 * Coerce untrusted input into a document. Dates stay as YYYY-MM-DD strings —
 * a due date is a calendar day, not an instant, and storing it as a Date would
 * shift it by a day for anyone west of UTC.
 *
 * With `partial`, only the keys present are validated and returned, so a PATCH
 * of one field cannot blank the others.
 */
function sanitizeDoc(input, { partial = false } = {}) {
  const src = input && typeof input === 'object' ? input : {};
  const has = (k) => Object.prototype.hasOwnProperty.call(src, k);
  const out = {};
  const errors = [];

  const text = (key, max) => {
    if (partial && !has(key)) return;
    out[key] = typeof src[key] === 'string' ? src[key].trim().slice(0, max) : '';
  };

  const date = (key) => {
    if (partial && !has(key)) return;
    const v = src[key];
    if (v === null || v === undefined || v === '') out[key] = '';
    else if (isDateString(v)) out[key] = v;
    else errors.push(`${key} must be a real date (YYYY-MM-DD)`);
  };

  text('vendor', 120);
  text('invoiceNo', 60);
  text('note', 2000);
  text('rawText', MAX_RAW_TEXT);
  date('docDate');
  date('dueDate');

  if (!partial || has('docType')) {
    out.docType = DOC_TYPES.includes(src.docType) ? src.docType : 'other';
  }

  if (!partial || has('category')) {
    out.category = DOC_CATEGORIES.includes(src.category) ? src.category : 'Other';
  }

  if (!partial || has('currency')) {
    const c = typeof src.currency === 'string' ? src.currency.trim().toUpperCase() : '';
    out.currency = /^[A-Z]{3}$/.test(c) ? c : 'INR';
  }

  if (!partial || has('gstin')) {
    out.gstin = typeof src.gstin === 'string' ? src.gstin.trim().toUpperCase().slice(0, 20) : '';
  }

  for (const key of ['amount', 'tax']) {
    if (partial && !has(key)) continue;
    const v = src[key];
    if (v === null || v === undefined || v === '') out[key] = null;
    else {
      const n = typeof v === 'number' ? v : parseFloat(String(v).replace(/,/g, ''));
      if (Number.isFinite(n) && n >= 0 && n <= 1e9) out[key] = round2(n);
      else errors.push(`${key} must be a positive number`);
    }
  }

  if (has('paid')) out.paid = Boolean(src.paid);
  if (has('needsReview')) out.needsReview = Boolean(src.needsReview);

  if (!partial) {
    if (!out.vendor) errors.push('vendor is required');
    out.paid = Boolean(src.paid);
  }

  return { ok: errors.length === 0, value: out, errors };
}

/** Only accept the JPEG data URLs the scanner produces, and cap their size. */
function validateImage(image) {
  if (image === undefined || image === null || image === '') return { ok: true, value: '' };
  if (typeof image !== 'string' || !/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(image)) {
    return { ok: false, error: 'image must be a JPEG data URL' };
  }
  if (image.length > MAX_IMAGE_CHARS) return { ok: false, error: 'image is too large' };
  // Every JPEG starts FF D8 FF, which is "/9j/" in base64. The label alone is
  // not proof: a data URL can claim image/jpeg and carry anything.
  if (!image.startsWith('data:image/jpeg;base64,/9j/')) return { ok: false, error: 'image is not a JPEG' };
  return { ok: true, value: image };
}

// ---------- filtering ----------

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * The client sends its own idea of "today" — the server runs in UTC, and "due
 * tomorrow" has to mean tomorrow where you are standing.
 */
function safeToday(today) {
  return isDateString(today) ? today : new Date().toISOString().slice(0, 10);
}

function plusDays(iso, days) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function buildDocQuery({ q, category, month, status, today } = {}) {
  const filter = {};
  const now = safeToday(today);
  const and = [];

  if (category && DOC_CATEGORIES.includes(category)) filter.category = category;

  if (typeof month === 'string' && /^\d{4}-\d{2}$/.test(month)) {
    filter.docDate = { $gte: `${month}-01`, $lte: `${month}-31` };
  }

  const unpaid = { paid: { $ne: true } };
  if (status === 'paid') filter.paid = true;
  else if (status === 'review') filter.needsReview = true;
  else if (status === 'unpaid') and.push(unpaid);
  else if (status === 'overdue') {
    and.push(unpaid, { dueDate: { $gt: '', $lt: now } });
  } else if (status === 'due-soon') {
    and.push(unpaid, { dueDate: { $gte: now, $lte: plusDays(now, DUE_SOON_DAYS) } });
  }

  const search = typeof q === 'string' ? q.trim().slice(0, 100) : '';
  if (search) {
    const re = new RegExp(escapeRegex(search), 'i');
    and.push({ $or: [{ vendor: re }, { invoiceNo: re }, { note: re }, { gstin: re }, { rawText: re }] });
  }

  if (and.length) filter.$and = and;
  return filter;
}

// ---------- totals ----------

function addTo(map, currency, amount) {
  map[currency] = round2((map[currency] || 0) + amount);
}

/**
 * Header figures over every document. Amounts are summed per currency —
 * adding rupees to dollars would produce a number that means nothing.
 */
function computeStats(docs, today) {
  const now = safeToday(today);
  const month = now.slice(0, 7);
  const soonEnd = plusDays(now, DUE_SOON_DAYS);

  const stats = {
    total: docs.length,
    spentThisMonth: {},
    unpaid: {},
    overdue: 0,
    dueSoon: 0,
    needsReview: 0,
  };

  for (const d of docs) {
    const amount = typeof d.amount === 'number' ? d.amount : 0;
    const currency = d.currency || 'INR';

    if (d.docDate && d.docDate.startsWith(month)) addTo(stats.spentThisMonth, currency, amount);

    if (d.needsReview) stats.needsReview += 1;

    if (d.paid) continue;
    if (amount) addTo(stats.unpaid, currency, amount);

    if (d.dueDate) {
      if (d.dueDate < now) stats.overdue += 1;
      else if (d.dueDate <= soonEnd) stats.dueSoon += 1;
    }
  }

  return stats;
}

// ---------- calendar ----------

function icsEscape(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

/** RFC 5545 asks for lines of at most 75 octets, continued with a leading space. */
function foldLine(line) {
  const out = [];
  let rest = line;
  while (Buffer.byteLength(rest) > 74) {
    let cut = 74;
    while (Buffer.byteLength(rest.slice(0, cut)) > 74) cut -= 1;
    out.push(rest.slice(0, cut));
    rest = ` ${rest.slice(cut)}`;
  }
  out.push(rest);
  return out.join('\r\n');
}

/**
 * An all-day event on the due date with two alerts: 9am the day before and
 * 9am on the day. iPhone Calendar raises these itself, so no server has to be
 * running when the bill falls due.
 */
function buildIcs(doc, now = new Date()) {
  if (!doc || !isDateString(doc.dueDate)) return null;

  const start = doc.dueDate.replace(/-/g, '');
  const end = plusDays(doc.dueDate, 1).replace(/-/g, '');
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

  const amount = typeof doc.amount === 'number' ? ` ${doc.currency || ''} ${doc.amount.toFixed(2)}`.trimEnd() : '';
  const summary = `Pay ${doc.vendor || 'bill'}${amount}`;

  const details = [
    doc.invoiceNo ? `Invoice ${doc.invoiceNo}` : '',
    doc.docDate ? `Dated ${doc.docDate}` : '',
    doc.note || '',
  ]
    .filter(Boolean)
    .join('\n');

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//CR7//Docs//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${doc._id}-due@cr7`,
    `DTSTAMP:${stamp}`,
    `DTSTART;VALUE=DATE:${start}`,
    `DTEND;VALUE=DATE:${end}`,
    `SUMMARY:${icsEscape(summary)}`,
    ...(details ? [`DESCRIPTION:${icsEscape(details)}`] : []),
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${icsEscape(summary)} is due tomorrow`,
    'TRIGGER:-PT15H',
    'END:VALARM',
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${icsEscape(summary)} is due today`,
    'TRIGGER:PT9H',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];

  return `${lines.map(foldLine).join('\r\n')}\r\n`;
}

// ---------- CSV ----------

function csvCell(value) {
  let s = value === null || value === undefined ? '' : String(value);
  // A leading = + - @ makes Excel run the cell as a formula. Scanned text is
  // untrusted, so neutralise it.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const CSV_COLUMNS = [
  ['Date', 'docDate'],
  ['Vendor', 'vendor'],
  ['Type', 'docType'],
  ['Category', 'category'],
  ['Invoice no', 'invoiceNo'],
  ['Amount', 'amount'],
  ['Tax', 'tax'],
  ['Currency', 'currency'],
  ['Due date', 'dueDate'],
  ['Paid', 'paid'],
  ['GSTIN', 'gstin'],
  ['Note', 'note'],
];

/** UTF-8 with a BOM, so Excel shows ₹ and other symbols correctly. */
function toCsv(docs) {
  const header = CSV_COLUMNS.map(([label]) => csvCell(label)).join(',');
  const rows = docs.map((d) =>
    CSV_COLUMNS.map(([, key]) => csvCell(key === 'paid' ? (d.paid ? 'yes' : 'no') : d[key])).join(','),
  );
  return `\uFEFF${[header, ...rows].join('\r\n')}\r\n`;
}

// ---------- database ----------

const LIST_PROJECTION = { image: 0, rawText: 0 };

function serialize(doc) {
  return { ...doc, _id: String(doc._id) };
}

async function listDocs(col, params = {}) {
  const filter = buildDocQuery(params);
  const docs = await col
    .find(filter, { projection: LIST_PROJECTION })
    .sort({ docDate: -1, createdAt: -1 })
    .limit(1000)
    .toArray();
  return docs.map(serialize);
}

async function docStats(col, today) {
  const all = await col
    .find({}, { projection: { amount: 1, currency: 1, docDate: 1, dueDate: 1, paid: 1, needsReview: 1 } })
    .toArray();
  return computeStats(all, today);
}

/**
 * `extras` is for fields only the server may set — the review flag, where the
 * document came from, a text fingerprint. They are merged after validation and
 * never read from `input`, so a client cannot forge them through POST /api/docs.
 */
async function createDoc(col, input, extras = {}) {
  const clean = sanitizeDoc(input);
  if (!clean.ok) return { error: clean.errors.join('; ') };

  const image = validateImage(input && input.image);
  if (!image.ok) return { error: image.error };

  const doc = {
    ...clean.value,
    needsReview: false,
    image: image.value,
    hasImage: Boolean(image.value),
    paidAt: null,
    createdAt: new Date(),
    ...extras,
  };

  const res = await col.insertOne(doc);
  const { image: _omit, rawText: _raw, ...light } = doc;
  return { doc: serialize({ ...light, _id: res.insertedId }) };
}

async function updateDoc(col, id, input) {
  if (!ObjectId.isValid(id)) return { error: 'Not found', status: 404 };

  const clean = sanitizeDoc(input, { partial: true });
  if (!clean.ok) return { error: clean.errors.join('; '), status: 400 };
  if (Object.keys(clean.value).length === 0) return { error: 'Nothing to update', status: 400 };

  const set = { ...clean.value };
  if ('paid' in set) set.paidAt = set.paid ? new Date() : null;

  const res = await col.findOneAndUpdate(
    { _id: new ObjectId(id) },
    { $set: set },
    { returnDocument: 'after', projection: LIST_PROJECTION },
  );

  return res ? { doc: serialize(res) } : { error: 'Not found', status: 404 };
}

async function deleteDoc(col, id) {
  if (!ObjectId.isValid(id)) return false;
  const res = await col.deleteOne({ _id: new ObjectId(id) });
  return res.deletedCount === 1;
}

async function getDocField(col, id, projection) {
  if (!ObjectId.isValid(id)) return null;
  const doc = await col.findOne({ _id: new ObjectId(id) }, { projection });
  return doc ? serialize(doc) : null;
}

module.exports = {
  DOC_TYPES,
  DUE_SOON_DAYS,
  isDateString,
  sanitizeDoc,
  validateImage,
  buildDocQuery,
  computeStats,
  buildIcs,
  toCsv,
  listDocs,
  docStats,
  createDoc,
  updateDoc,
  deleteDoc,
  getDocField,
};
