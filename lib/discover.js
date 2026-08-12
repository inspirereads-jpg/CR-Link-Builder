// Pull the article links out of a page.
//
// Extraction is trivial; filtering is the whole job. A typical article carries
// 100-300 anchors and the overwhelming majority are navigation, footer, legal
// and social chrome. Showing all of them would be worse than useless, so the
// heuristics below are deliberately aggressive — a missed link costs nothing
// (you still have the source page), a screen of junk costs you the feature.

const { decodeEntities } = require('./scrape');
const { normalizeUrl, domainOf } = require('./url');

const MAX_CANDIDATES = 120;

// Path fragments that are never the article you came for.
const JUNK_PATH = new RegExp(
  [
    'login',
    'signin',
    'sign-in',
    'signup',
    'sign-up',
    'register',
    'logout',
    'privacy',
    'terms',
    'cookie',
    'legal',
    'gdpr',
    'imprint',
    'disclaimer',
    'contact',
    'careers',
    'jobs',
    'advertise',
    'subscribe',
    'newsletter',
    'donate',
    'sitemap',
    'rss',
    'feed\\.xml',
    'atom\\.xml',
    'wp-admin',
    'wp-login',
    'cdn-cgi',
    'accessibility',
    'unsubscribe',
  ].join('|'),
  'i',
);

// Share widgets and platform chrome — links *to* social, not content.
const SOCIAL_HOST =
  /^(www\.)?(facebook|twitter|x|linkedin|pinterest|reddit|instagram|threads|tiktok|whatsapp|telegram|t)\.(com|me|co)$/i;

const SHARE_PATH = /\/(share|intent|sharer|submit)\b/i;

// Anchor text that identifies furniture rather than a headline. Anchored at
// both ends, so only a bare one-word label matches — an article titled
// "Ask HN: how do you..." keeps its place, a nav link reading just "ask"
// does not.
const JUNK_TEXT = new RegExp(
  `^(${[
    'home', 'menu', 'search', 'next', 'prev', 'previous', 'back', 'more',
    'read more', 'continue', 'click here', 'here', 'link', 'share', 'tweet',
    'post', 'comment', 'comments', 'reply', 'edit', 'skip to content', 'top',
    'close', 'new', 'past', 'ask', 'show', 'jobs', 'submit', 'hide', 'login',
    'about', 'help', 'faq', 'docs', 'blog', 'api', 'pricing', 'tags', 'archive',
    'guidelines', 'lists', 'threads', 'security', 'legal', 'apply', 'settings',
    '×', '→', '←', '\\d+',
  ].join('|')})$`,
  'i',
);

const MIN_TEXT = 3;

// Marketing button copy. These sit on perfectly good article links, so they
// are a signal to *relabel and demote*, never to discard — on a product site
// nearly every real link is labelled "Learn more".
const GENERIC_CTA = new RegExp(
  `^(${[
    'read( the)?( more| story| article| announcement| post| paper)?',
    'learn more',
    'view( the)?( docs| all| more| details| case study)?',
    'see( more| all| details| benchmarks| how| why)?',
    'get( started| gsap| \\w+)?',
    'find out more',
    'explore( all| more)?',
    'discover( more)?',
    'try( it)?( free| now)?',
    'sign up( free)?',
    'start( free| now| building)?',
    'book a demo',
    'request a demo',
    'watch( now| the video)?',
    'download( now)?',
    'continue reading',
    'full story',
    'more info(rmation)?',
    'details',
    'open',
    'go',
  ].join('|')})[\\s→>»]*$`,
  'i',
);

const STOPWORD_SLUG = /^(index|home|page|post|posts|blog|article|articles|en|www|amp|\d+)$/i;

/**
 * Turn a URL's last meaningful path segment into a readable label.
 *
 * `/blog/wikipedia-partnership` becomes "Wikipedia Partnership". Slugs are
 * usually the headline with the spaces swapped out, which makes them a far
 * better label than "Read story".
 */
function slugToTitle(url) {
  let path;
  try {
    path = new URL(url).pathname;
  } catch {
    return '';
  }

  // Strip extensions before the stopword check, or "/index.html" survives it
  // and becomes the title "Index".
  const segments = path
    .split('/')
    .filter(Boolean)
    .map((s) => s.replace(/\.(html?|php|aspx?|md)$/i, ''));

  while (segments.length && STOPWORD_SLUG.test(segments[segments.length - 1])) segments.pop();
  if (segments.length === 0) return '';

  const slug = segments[segments.length - 1]
    .replace(/[-_+]+/g, ' ')
    .replace(/%[0-9a-f]{2}/gi, ' ')
    .trim();

  // A hash or an id is not a title.
  if (!slug || slug.length < 4 || !/[a-z]{3}/i.test(slug)) return '';
  if (/^[0-9a-f]{8,}$/i.test(slug)) return '';

  return slug.replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 90);
}

/**
 * Rank a candidate by how much it looks like a piece of content rather than
 * site furniture. Sorting by this is what puts the article you wanted at the
 * top instead of buried among twelve "Learn more" links.
 */
function scoreCandidate({ url, text, external }) {
  let score = 0;

  const words = text.split(/\s+/).filter(Boolean).length;
  if (text.length >= 40) score += 3;
  else if (text.length >= 22) score += 2;
  if (words >= 5) score += 2;
  else if (words >= 3) score += 1;

  let path = '';
  try {
    path = new URL(url).pathname;
  } catch {
    /* scored as depth 0 */
  }

  const depth = path.split('/').filter(Boolean).length;
  if (depth >= 2) score += 2;
  else if (depth === 1) score += 1;

  // A slug of several hyphenated words reads like an article, not a section.
  const lastSegment = path.split('/').filter(Boolean).pop() || '';
  if ((lastSegment.match(/-/g) || []).length >= 2) score += 2;

  if (GENERIC_CTA.test(text)) score -= 4;
  if (depth <= 1 && words <= 2) score -= 2;
  if (external) score += 1;

  return score;
}

// Site furniture. On GitHub these alone contribute ~40 links — Copilot,
// Actions, Marketplace and friends — which would otherwise fill the candidate
// list before the page's actual content is reached.
const CHROME_BLOCKS =
  /<(nav|header|footer|aside|form|template|script|style|svg)\b[^>]*>[\s\S]*?<\/\1>/gi;

/**
 * Narrow to the part of the page that holds content.
 *
 * Strips site chrome, then prefers an explicit <main> or <article> region when
 * the page marks one — that is what turns a GitHub repo page from 40 nav links
 * into the README's actual list.
 */
function contentRegion(html) {
  const stripped = html.replace(CHROME_BLOCKS, ' ');

  // <article> before <main>, because <main> is often the whole application
  // shell. On a GitHub repo page <main> holds the file browser and commit
  // list, while <article> is the README — the part actually worth reading.
  // Greedy on purpose: an index page with many <article> cards yields all.
  for (const tag of ['article', 'main']) {
    const marked = stripped.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*)</${tag}>`, 'i'));
    // A region that strips down to almost nothing was decorative markup.
    if (marked && marked[1].length > 400) return marked[1];
  }

  return stripped;
}

/**
 * Pull every anchor out of raw HTML as {href, text}.
 *
 * Regex rather than a DOM parse, matching the rest of this codebase — we only
 * need href and the visible label, and this keeps the app dependency-free.
 */
function extractAnchors(html, { contentOnly = false } = {}) {
  if (typeof html !== 'string' || !html) return [];

  if (contentOnly) html = contentRegion(html);

  const out = [];
  const re = /<a\b[^>]*?\shref\s*=\s*["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;

  while ((match = re.exec(html)) !== null) {
    const href = match[1].trim();
    // Strip nested markup (icons, spans) to leave the readable label.
    const text = decodeEntities(match[2].replace(/<[^>]+>/g, ' '));
    if (href) out.push({ href, text });
  }

  return out;
}

function isJunkHref(href) {
  return (
    !href ||
    href.startsWith('#') ||
    /^(mailto|tel|javascript|data|blob|ftp):/i.test(href)
  );
}

/**
 * Resolve anchors against the page they came from, then drop the chrome.
 *
 * @param {Array<{href,text}>} anchors
 * @param {string} pageUrl the URL the HTML was actually served from
 * @returns {Array<{url, text, domain, external}>}
 */
function filterCandidates(anchors, pageUrl) {
  let base;
  try {
    base = new URL(pageUrl);
  } catch {
    return [];
  }

  const pageDomain = domainOf(pageUrl);
  const pageNormalized = normalizeUrl(pageUrl);
  const seen = new Set();
  const out = [];

  for (const { href, text } of anchors) {
    if (isJunkHref(href)) continue;

    let resolved;
    try {
      resolved = new URL(href, base).toString();
    } catch {
      continue;
    }

    const url = normalizeUrl(resolved);
    if (!url || url === pageNormalized || seen.has(url)) continue;

    const domain = domainOf(url);
    if (!domain) continue;
    if (SOCIAL_HOST.test(domain) || SHARE_PATH.test(url)) continue;

    let path;
    try {
      path = new URL(url).pathname;
    } catch {
      continue;
    }

    if (JUNK_PATH.test(path)) continue;

    // A bare domain root is a homepage, not an article.
    const external = domain !== pageDomain;
    if (external && path.replace(/\/+$/, '') === '') continue;

    const raw = text.trim();
    if (raw.length < MIN_TEXT || JUNK_TEXT.test(raw)) continue;

    // A generic button label tells you nothing about where it goes, but the
    // slug usually does. Prefer the slug, keep the button text as a hint.
    const generic = GENERIC_CTA.test(raw);
    const fromSlug = generic ? slugToTitle(url) : '';
    const label = (fromSlug || raw).slice(0, 160);

    seen.add(url);
    out.push({
      url,
      text: label,
      via: fromSlug ? raw : '', // what the page actually called it
      path: path === '/' ? '' : path.slice(0, 80),
      domain,
      external,
      score: scoreCandidate({ url, text: label, external }),
    });

    if (out.length >= MAX_CANDIDATES) break;
  }

  // Highest scoring first, page order preserved within a tier.
  return out
    .map((c, i) => ({ c, i }))
    .sort((a, b) => b.c.score - a.c.score || a.i - b.i)
    .map(({ c }) => c);
}

/**
 * Raw HTML plus its URL in, filtered candidates out.
 *
 * Tries the content region first. If a page has no usable <main>/<article> and
 * strips down to nothing, falls back to the whole document rather than
 * returning an empty list.
 */
function discoverLinks(html, pageUrl) {
  const fromContent = filterCandidates(extractAnchors(html, { contentOnly: true }), pageUrl);
  if (fromContent.length > 0) return fromContent;

  return filterCandidates(extractAnchors(html), pageUrl);
}

module.exports = {
  extractAnchors,
  contentRegion,
  filterCandidates,
  discoverLinks,
  slugToTitle,
  scoreCandidate,
  MAX_CANDIDATES,
};
