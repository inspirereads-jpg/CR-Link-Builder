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

function decodeEntities(text) {
  return text
    .replace(/&(#x?[0-9a-f]+|\w+);/gi, (match, code) => {
      const key = code.toLowerCase();
      if (ENTITIES[key]) return ENTITIES[key];
      if (key.startsWith('#x')) {
        return String.fromCodePoint(parseInt(key.slice(2), 16)) || match;
      }
      if (key.startsWith('#')) {
        return String.fromCodePoint(parseInt(key.slice(1), 10)) || match;
      }
      return match;
    })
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

/**
 * Fetch a URL and extract its metadata.
 *
 * Never throws and never rejects. X, LinkedIn and Reddit routinely return 403
 * to non-browser clients — that is the expected case, not an error, so we
 * return empty metadata and let the model categorize from the URL alone.
 */
async function scrape(url) {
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

    if (!res.ok) return { title: '', description: '', blocked: true };

    const type = res.headers.get('content-type') || '';
    if (!type.includes('html')) return { title: '', description: '', blocked: false };

    return { ...extractMetadata(await res.text()), blocked: false };
  } catch {
    return { title: '', description: '', blocked: true };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { extractMetadata, decodeEntities, headSection, scrape };
