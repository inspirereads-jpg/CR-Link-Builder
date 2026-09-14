'use client';

import { useEffect, useMemo, useState } from 'react';
import { ZODIAC, ZODIAC_GLYPHS } from '@/lib/categories';
import { queryWords, highlightTerms } from '@/lib/paragraphs';
import { SearchIcon } from '@/components/Icons';

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Wrap the query words inside a matched paragraph in <mark>, case-insensitively. */
function highlight(text, words) {
  if (words.length === 0) return text;

  const wordSet = new Set(words.map((w) => w.toLowerCase()));
  const pattern = new RegExp(`(${words.map(escapeRegex).join('|')})`, 'gi');

  return text
    .split(pattern)
    .map((part, i) =>
      wordSet.has(part.toLowerCase()) ? (
        <mark key={i} className="hl">
          {part}
        </mark>
      ) : (
        <span key={i}>{part}</span>
      ),
    );
}

// How many full-text fetches run at once during "Fetch all missing". Each is
// a plain HTTP GET of one page — no model call — so this is about being a
// polite, bounded client, not about any API cost.
const BULK_CONCURRENCY = 3;

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let cursor = 0;

  async function pump() {
    while (cursor < items.length) {
      const i = cursor++;
      results[i] = await fn(items[i], i);
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, pump));
  return results;
}

function timeAgo(iso) {
  if (!iso) return null;
  const seconds = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  const units = [
    ['y', 31536000],
    ['mo', 2592000],
    ['d', 86400],
    ['h', 3600],
    ['m', 60],
  ];
  for (const [label, size] of units) {
    if (seconds >= size) return `${Math.floor(seconds / size)}${label} ago`;
  }
  return 'just now';
}

/**
 * A reference archive over the Astrology category: fetch and store the full
 * article text for a link with one click, then read or copy it back later.
 * Unlike categorization, this needs no model — it's a plain page fetch — so
 * it's instant, free, and works the same whether or not the worker has ever
 * run.
 */
export default function AstrologyBank() {
  const [mode, setMode] = useState('browse'); // 'browse' | 'search'
  const [links, setLinks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [sign, setSign] = useState(null);
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(null);
  const [textCache, setTextCache] = useState({});
  const [busyIds, setBusyIds] = useState(() => new Set());
  const [bulk, setBulk] = useState(null);
  const [error, setError] = useState('');

  // Paragraph search — a different question from Browse's link filter: this
  // asks "where does this topic actually appear", not "which links match".
  const [pq, setPq] = useState('');
  const [results, setResults] = useState([]);
  const [searchedCount, setSearchedCount] = useState(0);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  // Gating/hint text counts what you actually typed; highlighting needs the
  // expanded demonym forms too, or a matched "Aquarians" would show up
  // unmarked and look like the search made a mistake.
  const pqWords = useMemo(() => queryWords(pq), [pq]);
  const hlWords = useMemo(() => highlightTerms(pq), [pq]);

  useEffect(() => {
    if (mode !== 'search') return;

    const words = queryWords(pq);
    if (words.length === 0) {
      setResults([]);
      setSearchError('');
      return;
    }

    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/bank/search?q=${encodeURIComponent(pq.trim())}`);
        const data = await res.json();
        if (res.ok) {
          setResults(data.results);
          setSearchedCount(data.searched);
          setSearchError('');
        } else {
          setSearchError(data.error || 'Could not search the bank.');
        }
      } catch {
        setSearchError('Could not reach the server.');
      } finally {
        setSearching(false);
      }
    }, 350);

    return () => clearTimeout(timer);
  }, [mode, pq]);

  async function load() {
    const params = new URLSearchParams({ category: 'Astrology', limit: '1000', sort: 'title' });
    if (sign) params.set('zodiac', sign);
    if (query.trim()) params.set('q', query.trim());

    try {
      const res = await fetch(`/api/links?${params}`);
      const data = await res.json();
      if (data.links) setLinks(data.links);
      else if (data.error) setError(data.error);
    } catch {
      setError('Could not reach the server.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setLoading(true);
    const timer = setTimeout(load, query ? 300 : 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sign, query]);

  const missing = useMemo(() => links.filter((l) => !l.hasFullText), [links]);

  function setBusy(id, on) {
    setBusyIds((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  async function fetchOne(id, { autoExpand = false } = {}) {
    setBusy(id, true);
    setError('');

    try {
      const res = await fetch(`/api/links/${id}/text`, { method: 'POST' });
      const data = await res.json();

      if (!res.ok) {
        setError(`${data.error || 'Could not fetch that page.'}`);
        return false;
      }

      setTextCache((c) => ({ ...c, [id]: data.link.fullText }));
      setLinks((prev) =>
        prev.map((l) =>
          l._id === id
            ? { ...l, hasFullText: true, fullTextFetchedAt: data.link.fullTextFetchedAt }
            : l,
        ),
      );
      if (autoExpand) setExpanded(id);
      return true;
    } catch {
      setError('Could not reach the server.');
      return false;
    } finally {
      setBusy(id, false);
    }
  }

  async function readOne(id) {
    if (expanded === id) {
      setExpanded(null);
      return;
    }

    // Already have it from this session — no need to ask the server again.
    if (textCache[id] !== undefined) {
      setExpanded(id);
      return;
    }

    setBusy(id, true);
    try {
      const res = await fetch(`/api/links/${id}/text`);
      const data = await res.json();
      if (res.ok) {
        setTextCache((c) => ({ ...c, [id]: data.link.fullText }));
        setExpanded(id);
      } else {
        setError(data.error || 'Could not load the saved text.');
      }
    } finally {
      setBusy(id, false);
    }
  }

  async function fetchAllMissing() {
    const targets = missing.map((l) => l._id);
    if (targets.length === 0) return;

    setBulk({ done: 0, total: targets.length });
    let done = 0;

    await mapLimit(targets, BULK_CONCURRENCY, async (id) => {
      await fetchOne(id);
      done += 1;
      setBulk({ done, total: targets.length });
    });

    setBulk(null);
  }

  async function copyText(id) {
    try {
      await navigator.clipboard?.writeText(textCache[id] || '');
    } catch {
      /* clipboard permission denied — nothing useful to do about it here */
    }
  }

  return (
    <div className="bank">
      <div className="bank-mode" role="tablist">
        <button
          role="tab"
          aria-selected={mode === 'browse'}
          className={mode === 'browse' ? 'active' : ''}
          onClick={() => setMode('browse')}
        >
          Browse
        </button>
        <button
          role="tab"
          aria-selected={mode === 'search'}
          className={mode === 'search' ? 'active' : ''}
          onClick={() => setMode('search')}
        >
          Search
        </button>
      </div>

      {mode === 'search' ? (
        <div className="bank-search-mode">
          <div className="searchbar bank-search">
            <span className="search-icon" aria-hidden="true">
              <SearchIcon />
            </span>
            <input
              className="search"
              value={pq}
              onChange={(e) => setPq(e.target.value)}
              placeholder="e.g. mars in pisces"
              autoFocus
            />
          </div>

          <div className="bank-search-hint">
            {pqWords.length === 0
              ? `Searching the ${searchedCount || 0} article${searchedCount === 1 ? '' : 's'} you've fetched so far — the rest need "Fetch & Save" in Browse first.`
              : searching
                ? 'Searching…'
                : searchError
                  ? searchError
                  : `${results.length} paragraph${results.length === 1 ? '' : 's'} found across ${searchedCount} fetched article${searchedCount === 1 ? '' : 's'}`}
          </div>

          {pqWords.length > 0 && !searching && !searchError && results.length === 0 && (
            <div className="empty-state">
              No saved article mentions all of that. Fetch more from Browse, or try fewer words.
            </div>
          )}

          <div className="bank-list">
            {results.map((r, i) => (
              <div key={`${r.linkId}-${i}`} className="bank-row search-hit">
                <p className="bank-snippet">{highlight(r.paragraph, hlWords)}</p>
                <div className="bank-meta">
                  <a href={r.url} target="_blank" rel="noreferrer" className="bank-title small">
                    {r.title || r.url}
                  </a>
                  <span>{r.domain}</span>
                  {r.zodiac?.map((s) => (
                    <span key={s} className="tag sign">
                      <span className="glyph" aria-hidden="true">
                        {ZODIAC_GLYPHS[s]}
                      </span>{' '}
                      {s}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <>
      <div className="bank-toolbar">
        <div className="searchbar bank-search">
          <span className="search-icon" aria-hidden="true">
            <SearchIcon />
          </span>
          <input
            className="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search the astrology bank…"
          />
        </div>

        <button
          className="btn"
          onClick={fetchAllMissing}
          disabled={Boolean(bulk) || missing.length === 0}
        >
          {bulk
            ? `Fetching ${bulk.done}/${bulk.total}…`
            : missing.length === 0
              ? 'All saved'
              : `Fetch all missing (${missing.length})`}
        </button>
      </div>

      <div className="bank-signs">
        <button className={`sign-pill${!sign ? ' active' : ''}`} onClick={() => setSign(null)}>
          All signs
        </button>
        {ZODIAC.map((s) => (
          <button
            key={s}
            className={`sign-pill${sign === s ? ' active' : ''}`}
            onClick={() => setSign(sign === s ? null : s)}
          >
            <span className="glyph" aria-hidden="true">
              {ZODIAC_GLYPHS[s]}
            </span>{' '}
            {s}
          </button>
        ))}
      </div>

      {error && <div className="bank-error">{error}</div>}

      {loading ? (
        <div className="empty-state">Loading…</div>
      ) : links.length === 0 ? (
        <div className="empty-state">No astrology links match that yet.</div>
      ) : (
        <div className="bank-list">
          {links.map((link) => {
            const busy = busyIds.has(link._id);
            const open = expanded === link._id;

            return (
              <div key={link._id} className={`bank-row${open ? ' open' : ''}`}>
                <div className="bank-row-main">
                  <div className="bank-row-body">
                    <a
                      className="bank-title"
                      href={link.url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {link.title || link.url}
                    </a>

                    <div className="bank-meta">
                      <span>{link.domain}</span>
                      {link.zodiac?.map((s) => (
                        <span key={s} className="tag sign">
                          <span className="glyph" aria-hidden="true">
                            {ZODIAC_GLYPHS[s]}
                          </span>{' '}
                          {s}
                        </span>
                      ))}
                      {link.hasFullText ? (
                        <span className="tag">saved {timeAgo(link.fullTextFetchedAt)}</span>
                      ) : (
                        <span className="tag waiting">not saved</span>
                      )}
                    </div>
                  </div>

                  <div className="bank-row-actions">
                    {link.hasFullText ? (
                      <>
                        <button
                          className="btn-ghost"
                          onClick={() => readOne(link._id)}
                          disabled={busy}
                        >
                          {busy ? '…' : open ? 'Hide' : 'Read'}
                        </button>
                        <button
                          className="btn-ghost"
                          onClick={() => fetchOne(link._id, { autoExpand: true })}
                          disabled={busy}
                        >
                          {busy ? '…' : 'Refresh'}
                        </button>
                      </>
                    ) : (
                      <button
                        className="btn"
                        onClick={() => fetchOne(link._id, { autoExpand: true })}
                        disabled={busy}
                      >
                        {busy ? 'Fetching…' : 'Fetch & Save'}
                      </button>
                    )}
                  </div>
                </div>

                {open && (
                  <div className="bank-text-wrap">
                    <div className="bank-text-head">
                      <span>{textCache[link._id]?.length.toLocaleString() || 0} characters</span>
                      <button className="btn-ghost" onClick={() => copyText(link._id)}>
                        Copy text
                      </button>
                    </div>
                    <div className="bank-text">
                      {textCache[link._id] === undefined ? 'Loading…' : textCache[link._id]}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
        </>
      )}
    </div>
  );
}
