'use client';

import { CATEGORIES, ZODIAC_GLYPHS } from '@/lib/categories';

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

export default function LinkRow({ link, index, onDelete, onRecategorize, onRetry }) {
  const pending = link.status === 'pending' || link.status === 'working';
  const failed = link.status === 'failed';

  return (
    <article
      className={`link-row${pending ? ' pending' : ''}`}
      style={{ '--i': index }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={link.favicon} alt="" loading="lazy" />

      <div className="link-body">
        <a className="link-title" href={link.url} target="_blank" rel="noreferrer">
          {link.title || link.url}
        </a>

        {link.summary && <p className="link-summary">{link.summary}</p>}

        <div className="link-meta">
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

      <div className="link-actions">
        {failed && (
          <button className="btn-ghost" onClick={() => onRetry(link._id)}>
            Retry
          </button>
        )}

        {!pending && (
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
        )}

        <button
          className="icon-btn"
          onClick={() => onDelete(link._id)}
          aria-label="Delete link"
        >
          ✕
        </button>
      </div>
    </article>
  );
}
