'use client';

import { CATEGORIES, ZODIAC, ZODIAC_GLYPHS } from '@/lib/categories';

function NavItem({ label, glyph, count, active, onClick }) {
  return (
    <button
      className={`nav-item${active ? ' active' : ''}${count ? '' : ' empty'}`}
      onClick={onClick}
      aria-pressed={active}
    >
      {glyph && (
        <span className="glyph" aria-hidden="true">
          {glyph}
        </span>
      )}
      <span className="label">{label}</span>
      {/* Dotted leader, the way a printed index runs the eye to the number. */}
      <span className="leader" aria-hidden="true" />
      <span className="count">{count || '—'}</span>
    </button>
  );
}

export default function Sidebar({ stats, category, zodiac, onFilter, open }) {
  const toggle = (key, value) => {
    const current = key === 'category' ? category : zodiac;
    onFilter({ [key]: value === current ? null : value });
  };

  return (
    <aside id="index-nav" className={`sidebar${open ? ' open' : ''}`}>
      <div className="brand">
        <h1>LinkDump</h1>
        <p>an index of found things</p>
      </div>

      <NavItem
        label="Everything"
        count={stats.total}
        active={!category && !zodiac}
        onClick={() => onFilter({ category: null, zodiac: null })}
      />

      <div className="nav-label">Category</div>
      {CATEGORIES.map((name) => (
        <NavItem
          key={name}
          label={name}
          count={stats.categories?.[name]}
          active={category === name}
          onClick={() => toggle('category', name)}
        />
      ))}

      <div className="nav-label">Zodiac</div>
      {ZODIAC.map((sign) => (
        <NavItem
          key={sign}
          label={sign}
          glyph={ZODIAC_GLYPHS[sign]}
          count={stats.zodiac?.[sign]}
          active={zodiac === sign}
          onClick={() => toggle('zodiac', sign)}
        />
      ))}
    </aside>
  );
}
