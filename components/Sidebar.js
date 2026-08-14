'use client';

import { CATEGORIES, ZODIAC, ZODIAC_GLYPHS } from '@/lib/categories';
import { CategoryIcon, ClockIcon, LogoMark, StarIcon } from '@/components/Icons';

function NavItem({ label, icon, glyph, node, count, active, onClick }) {
  return (
    <button
      className={`nav-item${active ? ' active' : ''}${count ? '' : ' empty'}`}
      onClick={onClick}
      aria-pressed={active}
    >
      <span className="nav-icon">
        {node ||
          (glyph ? (
            <span className="glyph" aria-hidden="true">
              {glyph}
            </span>
          ) : (
            <CategoryIcon name={icon} />
          ))}
      </span>
      <span className="label">{label}</span>
      <span className="count">{count || '—'}</span>
    </button>
  );
}

export default function Sidebar({
  stats,
  category,
  zodiac,
  favorite,
  readLater,
  onFilter,
  open,
}) {
  // Picking a category clears the flag views and vice versa — they are
  // alternative ways of slicing the same list, not stackable filters.
  const toggle = (key, value) => {
    const current = key === 'category' ? category : zodiac;
    onFilter({ [key]: value === current ? null : value, favorite: false, readLater: false });
  };

  const noSlice = !category && !zodiac && !favorite && !readLater;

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
          active={noSlice}
          onClick={() => onFilter({ category: null, zodiac: null, favorite: false, readLater: false })}
        />

        <NavItem
          label="Favorites"
          node={<StarIcon filled={favorite} />}
          count={stats.favorites}
          active={favorite}
          onClick={() =>
            onFilter({ favorite: !favorite, readLater: false, category: null, zodiac: null })
          }
        />

        <NavItem
          label="Read later"
          node={<ClockIcon />}
          count={stats.readLater}
          active={readLater}
          onClick={() =>
            onFilter({ readLater: !readLater, favorite: false, category: null, zodiac: null })
          }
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
