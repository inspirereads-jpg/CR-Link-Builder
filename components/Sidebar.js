'use client';

import { CATEGORIES, ZODIAC, ZODIAC_GLYPHS } from '@/lib/categories';
import { CategoryIcon, LogoMark } from '@/components/Icons';

function NavItem({ label, icon, glyph, count, active, onClick }) {
  return (
    <button
      className={`nav-item${active ? ' active' : ''}${count ? '' : ' empty'}`}
      onClick={onClick}
      aria-pressed={active}
    >
      <span className="nav-icon">
        {glyph ? (
          <span className="glyph" aria-hidden="true">
            {glyph}
          </span>
        ) : (
          <CategoryIcon name={icon} />
        )}
      </span>
      <span className="label">{label}</span>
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
        <span className="brand-mark">
          <LogoMark />
        </span>
        <span className="brand-text">
          <h1>CR7</h1>
          <p>Chetans Dashbord</p>
        </span>
      </div>

      <nav className="nav-scroll">
        <NavItem
          label="Everything"
          icon="Everything"
          count={stats.total}
          active={!category && !zodiac}
          onClick={() => onFilter({ category: null, zodiac: null })}
        />

        <div className="nav-label">Category</div>
        {CATEGORIES.map((name) => (
          <NavItem
            key={name}
            label={name}
            icon={name}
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
      </nav>

      {/* The mockup had an upgrade advert here. There are no plans to upgrade
          to, so the slot shows the one thing that genuinely needs your
          attention: links the worker hasn't reached yet. */}
      {stats.pending > 0 && (
        <div className="nav-footer">
          <strong>{stats.pending} awaiting</strong>
          <span>
            run <code>node worker.js</code>
          </span>
        </div>
      )}
    </aside>
  );
}
