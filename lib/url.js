// URL cleanup and extraction. Pure functions, no I/O — this is where the
// fiddly edge cases live, so it carries the bulk of the unit tests.

// Params that identify a campaign or a click, never a resource. Two URLs that
// differ only by these are the same page and must dedupe together.
const TRACKING_PARAMS = [
  /^utm_/i,
  /^fbclid$/i,
  /^gclid$/i,
  /^msclkid$/i,
  /^mc_(cid|eid)$/i,
  /^igshid$/i,
  /^ref_src$/i,
  /^si$/i, // YouTube share tracking
  /^feature$/i,
  /^_hs(enc|mi)$/i,
  /^yclid$/i,
];

function isTracking(name) {
  return TRACKING_PARAMS.some((re) => re.test(name));
}

/**
 * Canonical form used for storage and dedupe. Returns null if unparseable.
 */
function normalizeUrl(raw) {
  if (typeof raw !== 'string') return null;

  let input = raw.trim();
  if (!input) return null;

  if (!/^https?:\/\//i.test(input)) {
    // Reject things that merely contain a dot ("v1.2", "hello.")
    if (!/^[\w-]+(\.[\w-]+)+([/?#]|$)/.test(input)) return null;
    input = `https://${input}`;
  }

  let u;
  try {
    u = new URL(input);
  } catch {
    return null;
  }

  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (!u.hostname.includes('.')) return null;

  u.hostname = u.hostname.toLowerCase().replace(/^www\./, '');
  u.hash = '';

  for (const name of [...u.searchParams.keys()]) {
    if (isTracking(name)) u.searchParams.delete(name);
  }
  u.searchParams.sort();

  // Trailing slash on a path is never meaningful; on the root it is required.
  if (u.pathname.length > 1 && u.pathname.endsWith('/')) {
    u.pathname = u.pathname.replace(/\/+$/, '');
  }

  let out = u.toString();
  if (u.pathname === '/' && !u.search) out = out.replace(/\/$/, '');
  return out;
}

function domainOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function faviconFor(url) {
  const domain = domainOf(url);
  return domain ? `https://www.google.com/s2/favicons?domain=${domain}&sz=64` : '';
}

/**
 * Pull every URL out of a paste blob. Handles one link or fifty, newline- or
 * space-separated, with junk text mixed in. Deduped, order preserved.
 */
function extractUrls(text) {
  if (typeof text !== 'string') return [];

  const seen = new Set();
  const out = [];

  for (const token of text.split(/[\s\r\n]+/)) {
    if (!token) continue;
    // Strip wrapping punctuation from pasted prose: (https://x.com), "link",
    const cleaned = token.replace(/^[<("'[]+/, '').replace(/[>)"'\].,;]+$/, '');
    const normalized = normalizeUrl(cleaned);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      out.push(normalized);
    }
  }

  return out;
}

module.exports = { normalizeUrl, domainOf, faviconFor, extractUrls };
