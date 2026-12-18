// Documents arriving from the iPhone Shortcut: Apple's on-device reader turns
// the photo into text, and this turns that text into a document waiting for
// review. Pure functions — the route does the database work.
//
// Principle, borrowed from how links are captured: a capture is never refused
// because it was hard to read. An unreadable vendor becomes a placeholder and
// the document is saved flagged "needs review", rather than failing in a
// Shortcut at the moment you are standing in a shop.

const crypto = require('crypto');
const { parseReceipt } = require('./receipt');

const MAX_TEXT = 20_000;
const MIN_TEXT_CHARS = 3;
const UNKNOWN_VENDOR = 'Unreviewed scan';

// Names a Shortcut author might plausibly use for the fields.
const TEXT_KEYS = ['text', 'ocr', 'content', 'body', 'extracted'];
const IMAGE_KEYS = ['image', 'photo', 'picture', 'jpeg', 'jpg'];

function pick(payload, names) {
  if (!payload || typeof payload !== 'object') return undefined;
  for (const name of names) {
    if (payload[name] !== undefined && payload[name] !== null && payload[name] !== '') return payload[name];
  }
  return undefined;
}

/**
 * A fingerprint of the text that ignores case and spacing, so the same scan
 * sent twice (a Shortcut retry, a double tap) is recognised as one document.
 */
function textHash(text) {
  const normal = String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();
  return crypto.createHash('sha256').update(normal).digest('hex');
}

/**
 * Accept a JPEG as raw base64 or a data URL — whichever a Shortcut produces —
 * and return a data URL. Returns '' when none was sent and null when one was
 * sent but is not a JPEG.
 *
 * The check is on the content, not the label: every JPEG begins with the bytes
 * FF D8 FF, which is "/9j/" in base64. Anything else (HTML, SVG, a script) is
 * refused no matter what it claims to be.
 */
function normalizeImage(raw) {
  if (raw === undefined || raw === null || raw === '') return '';
  if (typeof raw !== 'string') return null;

  const b64 = raw
    .replace(/^\s*data:image\/jpe?g;base64,/i, '')
    .replace(/\s+/g, '');

  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return null;
  if (!b64.startsWith('/9j/')) return null;

  return `data:image/jpeg;base64,${b64}`;
}

function summarize(doc) {
  const money =
    typeof doc.amount === 'number' ? ` · ${doc.currency || 'INR'} ${doc.amount.toFixed(2)}` : '';
  const due = doc.dueDate ? ` · due ${doc.dueDate}` : '';
  return `${doc.vendor}${money}${due}`;
}

/**
 * Turn an incoming payload into a document ready to store.
 *
 * Returns { error } only when there is nothing to work with. Otherwise:
 *   input   — fields for createDoc (validated there)
 *   extras  — server-controlled fields the client must never be able to set
 *   summary — one line for the Shortcut's confirmation notification
 */
function planIngest(payload, { dayFirst = true } = {}) {
  const rawText = pick(payload, TEXT_KEYS);
  const text = typeof rawText === 'string' ? rawText.trim().slice(0, MAX_TEXT) : '';

  if (text.replace(/\s/g, '').length < MIN_TEXT_CHARS) {
    return { error: 'No text came through. Check that "Extract Text from Image" ran before this step.' };
  }

  const image = normalizeImage(pick(payload, IMAGE_KEYS));
  if (image === null) {
    return { error: 'The photo must be a JPEG. Add a "Convert Image" step to JPEG before encoding it.' };
  }

  const parsed = parseReceipt(text, { dayFirst });
  const vendor = parsed.vendor || UNKNOWN_VENDOR;

  const input = {
    vendor,
    docType: parsed.docType,
    category: parsed.category,
    amount: parsed.amount,
    currency: parsed.currency,
    docDate: parsed.docDate || '',
    dueDate: parsed.dueDate || '',
    invoiceNo: parsed.invoiceNo,
    tax: parsed.tax,
    gstin: parsed.gstin,
    rawText: text,
    image,
  };

  const extras = {
    needsReview: true,
    source: 'shortcut',
    textHash: textHash(text),
  };

  return { input, extras, summary: summarize(input), identified: Boolean(parsed.vendor) };
}

module.exports = {
  MAX_TEXT,
  UNKNOWN_VENDOR,
  pick,
  textHash,
  normalizeImage,
  summarize,
  planIngest,
};
