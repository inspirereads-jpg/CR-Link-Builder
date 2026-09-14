// Paragraph-level search over the astrology bank's stored full text. Pure
// logic, no DB — the API route does the fetching, this does the matching.

const { ZODIAC } = require('./categories');

// Below this, a "paragraph" is usually a nav crumb or a one-word list item
// (breadcrumbs, menu items) rather than real prose. Filtering them out here
// means a query never surfaces "Traits" as its own match.
const MIN_PARAGRAPH_LENGTH = 40;

// Astrology writing almost always uses the demonym rather than the sign
// noun — "Aquarians have great potential" never contains the substring
// "Aquarius". A query for a sign name has to match these too, confirmed
// against real fetched pages during testing: "Aquarius career" found nothing
// until this existed, despite the article discussing exactly that.
const SIGN_DEMONYMS = {
  Aries: ['Arian', 'Arians'],
  Taurus: ['Taurean', 'Taureans'],
  Gemini: ['Geminian', 'Geminians'],
  Cancer: ['Cancerian', 'Cancerians'],
  Leo: ['Leos'],
  Virgo: ['Virgoan', 'Virgoans'],
  Libra: ['Libran', 'Librans'],
  Scorpio: ['Scorpios'],
  Sagittarius: ['Sagittarian', 'Sagittarians'],
  Capricorn: ['Capricorns', 'Capricornian'],
  Aquarius: ['Aquarian', 'Aquarians'],
  Pisces: ['Piscean', 'Pisceans'],
};

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Every literal form a query word could appear as. A word that isn't a sign
 * name passes through unchanged.
 */
function wordVariants(word) {
  const canonical = ZODIAC.find((s) => s.toLowerCase() === word.toLowerCase());
  return canonical ? [canonical, ...(SIGN_DEMONYMS[canonical] || [])] : [word];
}

/**
 * Split a stored full-text copy into candidate paragraphs. extractText's
 * readable mode already puts each block element on its own line — this just
 * drops the fragments too short to be a real match.
 */
function splitParagraphs(text) {
  if (typeof text !== 'string' || !text) return [];

  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length >= MIN_PARAGRAPH_LENGTH);
}

function queryWords(query) {
  return typeof query === 'string'
    ? query.trim().split(/\s+/).filter((w) => w.length >= 2)
    : [];
}

/**
 * Which paragraphs contain every query word. AND-of-words rather than an
 * exact phrase, so "mars in pisces" still finds "when Mars moves into
 * Pisces" — a phrase match is ranked first, but not required.
 */
function searchParagraphs(paragraphs, query) {
  const words = queryWords(query);
  if (words.length === 0) return [];

  // One regex per typed word, each matching any of that word's variants —
  // AND across the words you typed, OR within a word's own demonym forms.
  const wordPatterns = words.map(
    (w) => new RegExp(`(?:${wordVariants(w).map(escapeRegex).join('|')})`, 'i'),
  );
  const phrasePattern = new RegExp(escapeRegex(query.trim()), 'i');

  const hits = [];
  for (const paragraph of paragraphs) {
    if (!wordPatterns.every((re) => re.test(paragraph))) continue;
    hits.push({ paragraph, exact: phrasePattern.test(paragraph) });
  }

  // Exact-phrase paragraphs first; stable order within each tier.
  return hits
    .map((hit, i) => ({ hit, i }))
    .sort((a, b) => Number(b.hit.exact) - Number(a.hit.exact) || a.i - b.i)
    .map(({ hit }) => hit);
}

/**
 * The flat list of literal strings to highlight for a query — every variant
 * of every typed word. Used client-side so "Aquarians" lights up in a result
 * even though the query was "aquarius"; without this the result would show
 * up correctly but look unmarked, like the match was a mistake.
 */
function highlightTerms(query) {
  return queryWords(query).flatMap(wordVariants);
}

module.exports = {
  splitParagraphs,
  searchParagraphs,
  queryWords,
  highlightTerms,
  MIN_PARAGRAPH_LENGTH,
};
