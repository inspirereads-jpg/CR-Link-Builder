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

    const label = text.trim();
    if (label.length < MIN_TEXT || JUNK_TEXT.test(label)) continue;

    seen.add(url);
    out.push({ url, text: label.slice(0, 160), domain, external });

    if (out.length >= MAX_CANDIDATES) break;
  }

  return out;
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
  MAX_CANDIDATES,
};
