'use client';

import { useState } from 'react';
import { LinkIcon } from '@/components/Icons';

export default function ScrapePanel({ onSaved }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [source, setSource] = useState(null);
  const [candidates, setCandidates] = useState([]);
  const [picked, setPicked] = useState(() => new Set());
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState('');
  // Off by default: on an awesome-list or a docs index the valuable links are
  // same-domain, so hiding them out of the gate would show you nothing.
  const [externalOnly, setExternalOnly] = useState(false);

  const visible = externalOnly ? candidates.filter((c) => c.external) : candidates;
  const selectable = visible.filter((c) => !c.saved);

  async function scrape(event) {
    event.preventDefault();
    if (!url.trim() || busy) return;

    setBusy(true);
    setError('');
    setSaved('');
    setCandidates([]);
    setSource(null);
    setPicked(new Set());

    try {
      const res = await fetch('/api/discover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
      });
      const data = await res.json();

      if (!res.ok) {
        setError(data.error || 'Could not read that page.');
      } else {
        setSource(data.source);
        setCandidates(data.candidates);
        // Nothing pre-selected — picking is the point of the review step.
        if (data.candidates.length === 0) {
          setError('No article links found on that page.');
        }
      }
    } catch {
      setError('Could not reach the server.');
    } finally {
      setBusy(false);
    }
  }

  function toggle(link) {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(link)) next.delete(link);
      else next.add(link);
      return next;
    });
  }

  function toggleAll() {
    const all = selectable.every((c) => picked.has(c.url));
    setPicked(all ? new Set() : new Set(selectable.map((c) => c.url)));
  }

  async function saveSelected() {
    if (picked.size === 0 || saving) return;

    setSaving(true);
    try {
      const res = await fetch('/api/links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: [...picked].join('\n') }),
      });
      const data = await res.json();

      if (data.error) {
        setError(data.error);
      } else {
        setSaved(`${data.added} saved${data.bumped ? `, ${data.bumped} already had` : ''}`);
        // Mark them saved in place rather than clearing — you can keep picking.
        setCandidates((prev) =>
          prev.map((c) => (picked.has(c.url) ? { ...c, saved: true } : c)),
        );
        setPicked(new Set());
        onSaved?.();
      }
    } catch {
      setError('Could not save.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="scrape">
      <form className="composer" onSubmit={scrape}>
        <span className="composer-mark" aria-hidden="true">
          <LinkIcon />
        </span>

        <div className="composer-main">
          <input
            className="scrape-input"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="Paste an article, roundup or awesome-list…"
          />
          <div className="composer-row">
            <span className="hint">
              {error ? <span className="err">{error}</span> : saved || 'Pulls the article links off that page'}
            </span>
            <button className="btn" type="submit" disabled={busy || !url.trim()}>
              {busy ? 'Reading…' : 'Scrape'}
            </button>
          </div>
        </div>
      </form>

      {source && candidates.length > 0 && (
        <>
          <div className="scrape-head">
            <div className="scrape-source">
              <strong>{source.title || source.url}</strong>
              <span>
                {visible.length} link{visible.length === 1 ? '' : 's'} found
              </span>
            </div>

            <div className="scrape-controls">
              <label className="check-inline">
                <input
                  type="checkbox"
                  checked={externalOnly}
                  onChange={(e) => setExternalOnly(e.target.checked)}
                />
                External only
              </label>
              <button className="btn-ghost" onClick={toggleAll} disabled={selectable.length === 0}>
                {selectable.length > 0 && selectable.every((c) => picked.has(c.url))
                  ? 'Clear'
                  : 'Select all'}
              </button>
              <button className="btn" onClick={saveSelected} disabled={picked.size === 0 || saving}>
                {saving ? 'Saving…' : `Save ${picked.size || ''}`.trim()}
              </button>
            </div>
          </div>

          <div className="candidates">
            {visible.map((c) => (
              <label key={c.url} className={`candidate${c.saved ? ' already' : ''}`}>
                <input
                  type="checkbox"
                  checked={picked.has(c.url)}
                  disabled={c.saved}
                  onChange={() => toggle(c.url)}
                />
                <span className="candidate-body">
                  <span className="candidate-text">{c.text}</span>
                  <span className="candidate-meta">
                    <span className="cand-domain">{c.domain}</span>
                    {/* The path is the honest label when a site calls
                        everything "Learn more". */}
                    {c.path && <span className="cand-path">{c.path}</span>}
                    {c.via && <span className="cand-via">labelled “{c.via}”</span>}
                    {c.saved && <span className="tag">already saved</span>}
                    {!c.external && <span className="tag waiting">same site</span>}
                  </span>
                </span>
                <a
                  className="candidate-open"
                  href={c.url}
                  target="_blank"
                  rel="noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  title="Open in a new tab"
                >
                  ↗
                </a>
              </label>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
