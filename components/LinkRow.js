'use client';

import { useEffect, useRef, useState } from 'react';
import { CATEGORIES, ZODIAC_GLYPHS } from '@/lib/categories';
import { ClockIcon, NoteIcon, StarIcon } from '@/components/Icons';

function timeAgo(iso) {
  const seconds = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  const units = [
    ['y', 31536000],
    ['mo', 2592000],
    ['d', 86400],
    ['h', 3600],
    ['m', 60],
  ];
  for (const [label, size] of units) {
    if (seconds >= size) return `${Math.floor(seconds / size)}${label}`;
  }
  return 'just now';
}

export default function LinkRow({
  link,
  index,
  onDelete,
  onRecategorize,
  onRetry,
  onNote,
  onFlag,
}) {
  const pending = link.status === 'pending' || link.status === 'working';
  const failed = link.status === 'failed';

  const [editing, setEditing] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [showDigest, setShowDigest] = useState(false);
  const [draft, setDraft] = useState(link.note || '');
  const inputRef = useRef(null);
  const menuRef = useRef(null);

  useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus();
      const end = inputRef.current.value.length;
      inputRef.current.setSelectionRange(end, end);
    }
  }, [editing]);

  // Close the overflow menu on any outside click or Escape.
  useEffect(() => {
    if (!menuOpen) return;

    function onDocClick(event) {
      if (menuRef.current && !menuRef.current.contains(event.target)) setMenuOpen(false);
    }
    function onEsc(event) {
      if (event.key === 'Escape') setMenuOpen(false);
    }

    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onEsc);
    };
  }, [menuOpen]);

  function openNote() {
    setDraft(link.note || '');
    setEditing(true);
    setMenuOpen(false);
  }

  function commit() {
    setEditing(false);
    if (draft.trim() !== (link.note || '')) onNote(link._id, draft.trim());
  }

  function onKeyDown(event) {
    if (event.key === 'Escape') {
      setDraft(link.note || '');
      setEditing(false);
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      commit();
    }
  }

  return (
    <article className={`card${pending ? ' pending' : ''}`} style={{ '--i': index }}>
      <span className="card-thumb">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={link.favicon} alt="" loading="lazy" />
      </span>

      <div className="card-body">
        <a className="card-title" href={link.url} target="_blank" rel="noreferrer">
          {link.title || link.url}
        </a>

        {link.summary && <p className="card-summary">{link.summary}</p>}

        {/* The longer read stays folded away — the list is for scanning, and
            two or three sentences per row would drown it. */}
        {link.digest && (
          <>
            <button
              className="digest-toggle"
              onClick={() => setShowDigest((v) => !v)}
              aria-expanded={showDigest}
            >
              {showDigest ? 'Hide summary' : 'What’s in it'}
              <span className={`chev${showDigest ? ' up' : ''}`} aria-hidden="true">
                ▾
              </span>
            </button>
            {showDigest && <p className="card-digest">{link.digest}</p>}
          </>
        )}

        {editing ? (
          <textarea
            ref={inputRef}
            className="note-input"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={onKeyDown}
            rows={2}
            placeholder="Why did you save this?"
            maxLength={2000}
          />
        ) : (
          link.note && (
            <button className="note" onClick={openNote} title="Edit note">
              {link.note}
            </button>
          )
        )}

        <div className="card-meta">
          <span>{link.domain}</span>
          <span className="dot">·</span>
          <span>{timeAgo(link.createdAt)}</span>

          {link.category && <span className="tag">{link.category}</span>}

          {link.zodiac?.map((sign) => (
            <span key={sign} className="tag sign">
              <span className="glyph" aria-hidden="true">
                {ZODIAC_GLYPHS[sign]}
              </span>{' '}
              {sign}
            </span>
          ))}

          {pending && <span className="tag waiting">awaiting worker</span>}
          {failed && <span className="tag error">{link.error || 'failed'}</span>}
        </div>
      </div>

      <div className="card-actions">
        <button
          className={`ghost-icon star${link.favorite ? ' on' : ''}`}
          onClick={() => onFlag(link._id, { favorite: !link.favorite })}
          aria-pressed={Boolean(link.favorite)}
          aria-label={link.favorite ? 'Remove from favorites' : 'Add to favorites'}
          title={link.favorite ? 'Remove from favorites' : 'Add to favorites'}
        >
          <StarIcon filled={Boolean(link.favorite)} />
        </button>

        <button
          className={`ghost-icon later${link.readLater ? ' on' : ''}`}
          onClick={() => onFlag(link._id, { readLater: !link.readLater })}
          aria-pressed={Boolean(link.readLater)}
          aria-label={link.readLater ? 'Remove from read later' : 'Save for later'}
          title={link.readLater ? 'Remove from read later' : 'Save for later'}
        >
          <ClockIcon />
        </button>

        <button
          className={`ghost-icon${link.note ? ' has-note' : ''}`}
          onClick={openNote}
          aria-label={link.note ? 'Edit note' : 'Add note'}
          title={link.note ? 'Edit note' : 'Add note'}
        >
          <NoteIcon />
        </button>

        {!pending && (
          <div className="select-wrap">
            <select
              value={link.category || ''}
              onChange={(e) => onRecategorize(link._id, e.target.value)}
              aria-label="Change category"
            >
              <option value="" disabled>
                Move to…
              </option>
              {CATEGORIES.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="menu-wrap" ref={menuRef}>
          <button
            className="ghost-icon"
            onClick={() => setMenuOpen((v) => !v)}
            aria-label="More actions"
            aria-expanded={menuOpen}
          >
            ⋮
          </button>

          {menuOpen && (
            <div className="menu" role="menu">
              <a href={link.url} target="_blank" rel="noreferrer" role="menuitem">
                Open link
              </a>
              <button
                role="menuitem"
                onClick={() => {
                  navigator.clipboard?.writeText(link.url);
                  setMenuOpen(false);
                }}
              >
                Copy URL
              </button>
              <button role="menuitem" onClick={openNote}>
                {link.note ? 'Edit note' : 'Add note'}
              </button>
              {failed && (
                <button
                  role="menuitem"
                  onClick={() => {
                    onRetry(link._id);
                    setMenuOpen(false);
                  }}
                >
                  Retry
                </button>
              )}
              <button
                role="menuitem"
                className="danger"
                onClick={() => {
                  onDelete(link._id);
                  setMenuOpen(false);
                }}
              >
                Delete
              </button>
            </div>
          )}
        </div>
      </div>
    </article>
  );
}
