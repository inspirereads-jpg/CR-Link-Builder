// Page metadata extraction. Deliberately regex-based rather than a DOM parser:
// we only ever want <title> and a handful of meta tags, and this keeps the
// worker dependency-free and the logic unit-testable.

const FETCH_TIMEOUT_MS = 10000;

// Upper bound on how much we regex-scan when a page has no </head> at all.
// Do NOT lower this expecting metadata to sit near the top — YouTube puts
// ~690KB of inline JSON before its og: tags, so a small cap silently drops the
// title on exactly the pages we most want it from.
const MAX_SCAN = 1_500_000;

const ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  '#39': "'",
  nbsp: ' ',
};

// Entity substitution only, whitespace untouched. Split out so extractText's
// readable mode can normalize whitespace itself without every run collapsing
// to a single line — decodeEntities below does exactly that collapse, which
// is right for a title but would flatten an entire article to one paragraph.
function decodeEntitiesRaw(text) {
  return text.replace(/&(#x?[0-9a-f]+|\w+);/gi, (match, code) => {
    const key = code.toLowerCase();
    if (ENTITIES[key]) return ENTITIES[key];
    if (key.startsWith('#x')) {
      return String.fromCodePoint(parseInt(key.slice(2), 16)) || match;
    }
    if (key.startsWith('#')) {
      return String.fromCodePoint(parseInt(key.slice(1), 10)) || match;
    }
    return match;
  });
}

function decodeEntities(text) {
  return decodeEntitiesRaw(text)
    .replace(/\s+/g, ' ')
    .trim();
}

function matchMeta(html, attr, value) {
  // Attribute order varies, so try both orderings rather than assuming one.
  const patterns = [
    new RegExp(`<meta[^>]+${attr}=["']${value}["'][^>]*content=["']([^"']*)["']`, 'i'),
    new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*${attr}=["']${value}["']`, 'i'),
  ];
  for (const re of patterns) {
    const m = html.match(re);
    if (m && m[1].trim()) return decodeEntities(m[1]);
  }
  return '';
}

/**
 * Narrow to the part of the document that can hold metadata. Cutting at
 * </head> keeps the regex scan bounded without guessing a byte offset, and
 * avoids matching og: strings that appear in body content or inline scripts.
 */
function headSection(html) {
  const end = html.search(/<\/head>/i);
  return end === -1 ? html.slice(0, MAX_SCAN) : html.slice(0, end);
}

/**
 * Pull title and description out of raw HTML. og: tags win over the plain
 * <title>/<meta name="description"> because they're written for humans.
 */
function extractMetadata(input) {
  if (typeof input !== 'string') return { title: '', description: '' };

  const html = headSection(input);

  const title =
    matchMeta(html, 'property', 'og:title') ||
    matchMeta(html, 'name', 'twitter:title') ||
    (() => {
      const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      return m ? decodeEntities(m[1]) : '';
    })();

  const description =
    matchMeta(html, 'property', 'og:description') ||
    matchMeta(html, 'name', 'description') ||
    matchMeta(html, 'name', 'twitter:description');

  return { title: title.slice(0, 300), description: description.slice(0, 600) };
}

// How much readable text to keep per page when the excerpt only has to
// support search. Capped deliberately: search runs a regex over this field,
// so storing whole articles would turn every query into a multi-megabyte
// collection scan. The opening of a page reliably contains what you'd search
// for.
const MAX_EXCERPT = 3000;

// A far larger ceiling for the astrology reference bank, where the point is
// the full article rather than a searchable snippet. Still bounded — a
// runaway page shouldn't become an unbounded document — but generous enough
// to hold a genuine long-form piece.
const MAX_FULL_TEXT = 20_000;

// Chrome and furniture — never the thing you saved the page for.
const STRIP_BLOCKS = /<(script|style|noscript|svg|template|nav|header|footer|aside|form)\b[^>]*>[\s\S]*?<\/\1>/gi;

/**
 * Reduce a page to readable prose. A heuristic, not a parser — good enough to
 * make "that article about X" findable months later, or to hold as reference.
 *
 * `maxLength` defaults to the search-sized excerpt; pass MAX_FULL_TEXT for the
 * fuller reference copy instead.
 */
function extractText(html, maxLength = MAX_EXCERPT, { readable = false } = {}) {
  if (typeof html !== 'string' || !html) return '';

  let text = html;

  // Everything above <body> is metadata we've already captured separately.
  const bodyStart = text.search(/<body[^>]*>/i);
  if (bodyStart !== -1) text = text.slice(bodyStart);

  text = text
    .replace(STRIP_BLOCKS, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|li|h[1-6]|br|tr)>/gi, ' \n')
    .replace(/<[^>]+>/g, ' ');

  if (!readable) {
    // The search excerpt: flattened to one line, matching what a regex scan
    // over a title-length field expects. decodeEntities does the collapsing.
    return decodeEntities(text).slice(0, maxLength);
  }

  // The reference copy: a person reads this, so paragraph breaks have to
  // survive. decodeEntities would flatten every newline along with the rest
  // of the whitespace, so entities are decoded without it and the newlines
  // from the </p></div></h1> replacements above are normalized by hand —
  // collapse horizontal runs, trim each line, cap blank-line runs at one.
  const normalized = decodeEntitiesRaw(text)
    .replace(/[ \t]+/g, ' ')
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return normalized.slice(0, maxLength);
}

/**
 * Fetch a page as HTML. Never throws — a block or a timeout is an ordinary
 * outcome here, reported as `blocked` rather than raised.
 *
 * `finalUrl` matters to the link scraper: relative hrefs must resolve against
 * wherever the redirects actually landed, not the URL that was requested.
 */
async function fetchHtml(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        // Plenty of sites serve a stub or a block page without a real UA.
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });

    if (!res.ok) return { html: '', finalUrl: res.url || url, blocked: true, status: res.status };

    const type = res.headers.get('content-type') || '';
    if (!type.includes('html')) {
      return { html: '', finalUrl: res.url || url, blocked: false, status: res.status };
    }

    return { html: await res.text(), finalUrl: res.url || url, blocked: false, status: res.status };
  } catch {
    return { html: '', finalUrl: url, blocked: true, status: 0 };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetch a URL and extract its metadata.
 *
 * X, LinkedIn and Reddit routinely return 403 to non-browser clients — that is
 * the expected case, not an error, so we return empty metadata and let the
 * model categorize from the URL alone.
 */
async function scrape(url) {
  const { html, blocked } = await fetchHtml(url);
  if (!html) return { title: '', description: '', excerpt: '', blocked };

  // One read of the body serves both — the page is already downloaded, so
  // keeping the prose costs nothing beyond the storage.
  return { ...extractMetadata(html), excerpt: extractText(html), blocked: false };
}

module.exports = {
  extractMetadata,
  extractText,
  decodeEntities,
  headSection,
  fetchHtml,
  scrape,
  MAX_FULL_TEXT,
};
