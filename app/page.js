'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Sidebar from '@/components/Sidebar';
import LinkRow from '@/components/LinkRow';
import ScrapePanel from '@/components/ScrapePanel';
import StatCards from '@/components/StatCards';
import AstrologyBank from '@/components/AstrologyBank';
import ScanPanel from '@/components/ScanPanel';
import DocsTable from '@/components/DocsTable';
import SettingsPanel from '@/components/SettingsPanel';
import { GridIcon, LinkIcon, ListIcon, SearchIcon } from '@/components/Icons';

const POLL_MS = 5000;
// Must match PAGE_SIZE in lib/links.js.
const PAGE_SIZE = 100;
// Stop polling after a minute of a stuck queue — that means the worker isn't
// running, and there's no point hammering the API until it is.
const MAX_IDLE_POLLS = 12;

export default function Home() {
  const [links, setLinks] = useState([]);
  // How many rows the list is currently showing. Grows by a page at a time;
  // resets whenever the filter changes so a new view starts from the top.
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [total, setTotal] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [stats, setStats] = useState({ categories: {}, zodiac: {}, pending: 0, total: 0 });
  const [category, setCategory] = useState(null);
  const [zodiac, setZodiac] = useState(null);
  const [favorite, setFavorite] = useState(false);
  const [readLater, setReadLater] = useState(false);
  const [sort, setSort] = useState('latest');
  const [query, setQuery] = useState('');
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [stalled, setStalled] = useState(false);
  const [failure, setFailure] = useState('');
  const [view, setView] = useState('list');
  const [tab, setTab] = useState('library');
  // Bumped when a scan is saved, so the Docs table reloads without a page refresh.
  const [docsKey, setDocsKey] = useState(0);
  // Mobile only — the index is 23 rows, far too much to sit above the list on
  // a phone, so it collapses behind a toggle. Ignored at desktop widths.
  const [navOpen, setNavOpen] = useState(false);

  const idlePolls = useRef(0);
  const lastPending = useRef(0);
  const searchRef = useRef(null);

  // "/" jumps to search, the way it does in GitHub and Slack. Ignored while
  // you are already typing somewhere, or it would swallow the character.
  useEffect(() => {
    function onKey(event) {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return;
      const el = document.activeElement;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) {
        return;
      }
      event.preventDefault();
      searchRef.current?.focus();
    }

    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (category) params.set('category', category);
    if (zodiac) params.set('zodiac', zodiac);
    if (query.trim()) params.set('q', query.trim());
    if (favorite) params.set('favorite', 'true');
    if (readLater) params.set('readLater', 'true');
    params.set('sort', sort);
    params.set('limit', String(limit));

    const [linksRes, statsRes] = await Promise.all([
      fetch(`/api/links?${params}`),
      fetch('/api/stats'),
    ]);

    if (linksRes.status === 401 || statsRes.status === 401) {
      window.location.href = '/login';
      return;
    }

    const linksData = await linksRes.json();
    const statsData = await statsRes.json();

    // Distinguish "the database is unreachable" from "you have no links" —
    // otherwise a bad MONGODB_URI silently looks like an empty collection.
    const problem = linksData.error || statsData.error;
    setFailure(problem || '');

    if (linksData.links) {
      setLinks(linksData.links);
      setTotal(linksData.total ?? linksData.links.length);
    }
    if (!statsData.error) setStats(statsData);
    setLoading(false);
    setLoadingMore(false);
  }, [category, zodiac, query, limit, favorite, readLater, sort]);

  // A new filter or search is a new view — start it at the first page rather
  // than carrying over however far you had scrolled in the previous one.
  useEffect(() => {
    setLimit(PAGE_SIZE);
  }, [category, zodiac, query, favorite, readLater, sort]);

  // Debounced so typing in the search box doesn't fire a request per keystroke.
  useEffect(() => {
    const timer = setTimeout(
      () => {
        load().catch((err) => {
          setFailure(err.message || 'Could not reach the server');
          setLoading(false);
          setLoadingMore(false);
        });
      },
      query ? 300 : 0,
    );
    return () => clearTimeout(timer);
  }, [load, query]);

  // Poll while the worker still has something to do, so rows fill in live.
  useEffect(() => {
    if (stats.pending === 0) {
      idlePolls.current = 0;
      setStalled(false);
      return;
    }

    if (stats.pending !== lastPending.current) {
      lastPending.current = stats.pending;
      idlePolls.current = 0;
      setStalled(false);
    }

    if (idlePolls.current >= MAX_IDLE_POLLS) {
      setStalled(true);
      return;
    }

    const timer = setTimeout(() => {
      idlePolls.current += 1;
      load().catch(() => {});
    }, POLL_MS);

    return () => clearTimeout(timer);
  }, [stats.pending, load]);

  async function save(event) {
    event.preventDefault();
    if (!text.trim() || saving) return;

    setSaving(true);
    try {
      const res = await fetch('/api/links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      const data = await res.json();

      if (data.error) {
        setNotice(data.error);
      } else if (data.added === 0 && data.bumped === 0) {
        setNotice('No links found in that.');
      } else {
        const bits = [];
        if (data.added) bits.push(`${data.added} added`);
        if (data.bumped) bits.push(`${data.bumped} already saved`);
        setNotice(bits.join(', '));
        setText('');
        idlePolls.current = 0;
        await load();
      }
    } catch {
      setNotice('Could not save — check your connection.');
    } finally {
      setSaving(false);
    }
  }

  async function mutate(id, init) {
    await fetch(`/api/links/${id}`, init);
    await load();
  }

  const patch = (id, body) =>
    mutate(id, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  const onDelete = (id) => mutate(id, { method: 'DELETE' });
  const onRecategorize = (id, value) => patch(id, { category: value });
  const onRetry = (id) => patch(id, { retry: true });
  const onNote = (id, note) => patch(id, { note });

  const onFlag = (id, body) => patch(id, body);

  function onFilter(next) {
    if ('category' in next) setCategory(next.category);
    if ('zodiac' in next) setZodiac(next.zodiac);
    if ('favorite' in next) setFavorite(next.favorite);
    if ('readLater' in next) setReadLater(next.readLater);
    setNavOpen(false);
  }

  const filtered = Boolean(query || category || zodiac || favorite || readLater);
  const slice = favorite ? 'Favorites' : readLater ? 'Read later' : zodiac || category;
  const headings = { scrape: 'Scrape', bank: 'Astrology Bank', scan: 'Scan', docs: 'Docs', settings: 'Settings' };
  const heading = headings[tab] || slice || 'Dashboard';

  return (
    <div className="shell">
      <div className="mobile-bar">
        <h1>CR7</h1>
        <button
          className="filter-toggle"
          onClick={() => setNavOpen((open) => !open)}
          aria-expanded={navOpen}
          aria-controls="index-nav"
        >
          <span>{zodiac || category || 'Everything'}</span>
          <span className="chev" aria-hidden="true">
            ▾
          </span>
        </button>
      </div>

      <Sidebar
        stats={stats}
        category={category}
        zodiac={zodiac}
        favorite={favorite}
        readLater={readLater}
        onFilter={onFilter}
        open={navOpen}
      />

      <main className="main">
        <header className="topbar">
          <h2>{heading}</h2>
          <div className="topbar-right">
            <div className="tabs" role="tablist">
              <button
                role="tab"
                aria-selected={tab === 'library'}
                className={tab === 'library' ? 'active' : ''}
                onClick={() => setTab('library')}
              >
                Library
              </button>
              <button
                role="tab"
                aria-selected={tab === 'scrape'}
                className={tab === 'scrape' ? 'active' : ''}
                onClick={() => setTab('scrape')}
              >
                Scrape
              </button>
              <button
                role="tab"
                aria-selected={tab === 'bank'}
                className={tab === 'bank' ? 'active' : ''}
                onClick={() => setTab('bank')}
              >
                Bank
              </button>
              <button
                role="tab"
                aria-selected={tab === 'scan'}
                className={tab === 'scan' ? 'active' : ''}
                onClick={() => setTab('scan')}
              >
                Scan
              </button>
              <button
                role="tab"
                aria-selected={tab === 'docs'}
                className={tab === 'docs' ? 'active' : ''}
                onClick={() => setTab('docs')}
              >
                Docs
              </button>
            </div>

            {/* Where the mockup showed an account menu. There are no accounts
                here — one password — so this is just the honest exit. */}
            <div className="topbar-actions">
              <button
                className={`btn-ghost${tab === 'settings' ? ' active' : ''}`}
                onClick={() => setTab(tab === 'settings' ? 'library' : 'settings')}
                aria-pressed={tab === 'settings'}
              >
                Settings
              </button>
              <button
                className="btn-ghost"
                onClick={async () => {
                  await fetch('/api/logout', { method: 'POST' });
                  window.location.href = '/login';
                }}
              >
                Sign out
              </button>
            </div>
          </div>
        </header>

        {tab === 'scrape' ? (
          // Saving from the scraper feeds the same queue, so refresh the
          // library counts behind the tab as soon as anything lands.
          <ScrapePanel onSaved={load} />
        ) : tab === 'bank' ? (
          <AstrologyBank />
        ) : tab === 'scan' ? (
          <ScanPanel
            onSaved={() => setDocsKey((k) => k + 1)}
            onOpenDocs={() => setTab('docs')}
          />
        ) : tab === 'settings' ? (
          <SettingsPanel />
        ) : tab === 'docs' ? (
          <DocsTable refreshKey={docsKey} onScan={() => setTab('scan')} />
        ) : (
          <>
        <StatCards stats={stats} onFilter={onFilter} />

        <form className="composer" onSubmit={save}>
          <span className="composer-mark" aria-hidden="true">
            <LinkIcon />
          </span>

          <div className="composer-main">
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Paste a link — or fifty, one per line…"
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') save(e);
              }}
            />
            <div className="composer-row">
              <span className="hint">{notice || 'Ctrl+Enter to save'}</span>
              <button className="btn" type="submit" disabled={saving || !text.trim()}>
                {saving ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>
        </form>

        <div className="searchbar">
          <span className="search-icon" aria-hidden="true">
            <SearchIcon />
          </span>
          <input
            ref={searchRef}
            className="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search titles, notes, page text…   (press /)"
          />
          {query && (
            <button className="clear-search" onClick={() => setQuery('')} aria-label="Clear search">
              ✕
            </button>
          )}

          <div className="sort-wrap">
            <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort order">
              <option value="latest">Latest</option>
              <option value="oldest">Oldest</option>
              <option value="title">A–Z</option>
            </select>
          </div>
        </div>

        <div className="status-line">
          {stats.pending > 0 &&
            (stalled ? (
              <>
                {stats.pending} waiting — run <code>node worker.js</code> to categorize them.
              </>
            ) : (
              <span className="working">Categorizing {stats.pending}…</span>
            ))}

          {/* Full-text search can match on page content you never see, so say
              how many hits there were rather than leaving it to be inferred. */}
          {/* Counts the whole match, not just the page currently loaded. */}
          {stats.pending === 0 && !loading && filtered && (
            <span>
              {total === 0 ? 'No matches' : `${total} ${total === 1 ? 'result' : 'results'}`}
              {query && ' for “' + query.trim() + '”'}
            </span>
          )}
        </div>

        {loading ? (
          <div className="empty-state">Loading…</div>
        ) : failure ? (
          <div className="empty-state">
            <strong>Can&apos;t reach the database.</strong>
            <div className="detail">{failure}</div>
          </div>
        ) : links.length === 0 ? (
          <div className="empty-state">
            {filtered ? 'Nothing matches that.' : 'Nothing collected yet.'}
          </div>
        ) : (
          <>
            <div className={`cards ${view}`}>
              {links.map((link, i) => (
                <LinkRow
                  key={link._id}
                  link={link}
                  index={i}
                  onDelete={onDelete}
                  onRecategorize={onRecategorize}
                  onRetry={onRetry}
                  onNote={onNote}
                  onFlag={onFlag}
                />
              ))}
            </div>

            <footer className="list-footer">
              {/* Says "of N" whenever more exist, so a truncated list can never
                  look like the whole collection. */}
              <span className="count-pill">
                {links.length < total
                  ? `Showing ${links.length} of ${total}`
                  : `Loaded ${links.length} item${links.length === 1 ? '' : 's'}`}
              </span>

              {links.length < total && (
                <button
                  className="btn-ghost load-more"
                  disabled={loadingMore}
                  onClick={async () => {
                    setLoadingMore(true);
                    setLimit((n) => n + PAGE_SIZE);
                  }}
                >
                  {loadingMore ? 'Loading…' : `Load ${Math.min(PAGE_SIZE, total - links.length)} more`}
                </button>
              )}

              <div className="view-toggle" role="group" aria-label="View style">
                <button
                  className={view === 'list' ? 'active' : ''}
                  onClick={() => setView('list')}
                  aria-pressed={view === 'list'}
                  aria-label="List view"
                >
                  <ListIcon />
                </button>
                <button
                  className={view === 'grid' ? 'active' : ''}
                  onClick={() => setView('grid')}
                  aria-pressed={view === 'grid'}
                  aria-label="Grid view"
                >
                  <GridIcon />
                </button>
              </div>
            </footer>
          </>
        )}
          </>
        )}
      </main>
    </div>
  );
}
