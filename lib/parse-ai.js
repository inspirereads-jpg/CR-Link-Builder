// Parses and sanitizes whatever the model hands back. Everything here assumes
// the input is untrustworthy: wrong category names, hallucinated signs, prose
// wrapped around the JSON, missing ids, wrong array length.

const {
  CATEGORIES,
  FALLBACK_CATEGORY,
  ZODIAC,
  SANSKRIT_SIGNS,
  NAKSHATRA_SIGNS,
} = require('./categories');

const CATEGORY_LOOKUP = new Map(CATEGORIES.map((c) => [c.toLowerCase(), c]));

const SIGN_LOOKUP = new Map([
  ...ZODIAC.map((s) => [s.toLowerCase(), s]),
  ...Object.entries(SANSKRIT_SIGNS).map(([k, v]) => [k.toLowerCase(), v]),
  ...Object.entries(NAKSHATRA_SIGNS).map(([k, v]) => [k.toLowerCase(), v]),
]);

const MAX_SUMMARY = 200;
const MAX_DIGEST = 900;

/**
 * Find the JSON array in a model response that may be wrapped in prose or a
 * ```json fence. Scans for a balanced [...] rather than regex-matching, so
 * brackets inside string values don't truncate it.
 */
function extractJsonArray(text) {
  if (typeof text !== 'string') return null;

  const start = text.indexOf('[');
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < text.length; i++) {
    const ch = text[i];

    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;

    if (ch === '[') depth++;
    else if (ch === ']') {
      depth--;
      if (depth === 0) {
        try {
          const parsed = JSON.parse(text.slice(start, i + 1));
          return Array.isArray(parsed) ? parsed : null;
        } catch {
          return null;
        }
      }
    }
  }

  return null;
}

function coerceCategory(value) {
  if (typeof value !== 'string') return FALLBACK_CATEGORY;
  return CATEGORY_LOOKUP.get(value.trim().toLowerCase()) || FALLBACK_CATEGORY;
}

function coerceZodiac(value) {
  if (!Array.isArray(value)) return [];

  const out = [];
  for (const entry of value) {
    if (typeof entry !== 'string') continue;
    const sign = SIGN_LOOKUP.get(entry.trim().toLowerCase());
    if (sign && !out.includes(sign)) out.push(sign);
  }
  // A link "about" every sign is about none of them in any useful sense.
  return out.length === ZODIAC.length ? [] : out;
}

function clamp(value, max) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim().replace(/\s+/g, ' ');
  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed;
}

function coerceSummary(value) {
  return clamp(value, MAX_SUMMARY);
}

/**
 * The longer digest. Same handling as the summary, just a bigger ceiling — a
 * model that ignores "2 to 3 sentences" and writes an essay gets truncated
 * rather than bloating the document.
 */
function coerceDigest(value) {
  return clamp(value, MAX_DIGEST);
}

/**
 * Turn a raw model response into results keyed by link id.
 *
 * Matches on the id the model echoes back rather than array position, so a
 * dropped or reordered entry can't misattribute a category to another link.
 * Ids the model never mentioned are simply absent from the result — the caller
 * leaves those links pending for the next run.
 *
 * @returns {Map<string, {category, zodiac, summary}>}
 */
function parseCategorization(text, expectedIds) {
  const results = new Map();
  const array = extractJsonArray(text);
  if (!array) return results;

  const allowed = new Set(expectedIds.map(String));

  for (const entry of array) {
    if (!entry || typeof entry !== 'object') continue;

    const id = String(entry.id ?? '').trim();
    if (!allowed.has(id) || results.has(id)) continue;

    results.set(id, {
      category: coerceCategory(entry.category),
      zodiac: coerceZodiac(entry.zodiac),
      summary: coerceSummary(entry.summary),
      digest: coerceDigest(entry.digest),
    });
  }

  return results;
}

module.exports = {
  extractJsonArray,
  coerceCategory,
  coerceZodiac,
  coerceSummary,
  coerceDigest,
  parseCategorization,
};
