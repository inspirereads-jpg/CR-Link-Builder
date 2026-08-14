'use client';

import { CategoryIcon, ClockIcon, SearchIcon, StarIcon, TrendIcon } from '@/components/Icons';

function ago(iso) {
  if (!iso) return '—';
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
 * Glanceable counts across the top. Every figure comes from /api/stats, which
 * the page already fetches on every refresh — no extra request.
 */
export default function StatCards({ stats, onFilter }) {
  const cards = [
    {
      key: 'total',
      label: 'Total links',
      value: stats.total ?? 0,
      note: 'All time',
      icon: <CategoryIcon name="Everything" />,
      tone: 'green',
      onClick: () => onFilter({ category: null, zodiac: null, favorite: false, readLater: false }),
    },
    {
      key: 'week',
      label: 'Added this week',
      value: stats.thisWeek ?? 0,
      note: 'Last 7 days',
      icon: <TrendIcon />,
      tone: 'green',
    },
    {
      key: 'cats',
      label: 'Categories used',
      value: stats.categoriesUsed ?? 0,
      note: 'Of 11',
      icon: <CategoryIcon name="Design" />,
      tone: 'green',
    },
    {
      key: 'fav',
      label: 'Favorites',
      value: stats.favorites ?? 0,
      note: 'Starred',
      icon: <StarIcon filled />,
      tone: 'gold',
      onClick: () => onFilter({ favorite: true, readLater: false }),
    },
    {
      key: 'later',
      label: 'Read later',
      value: stats.readLater ?? 0,
      note: 'Saved for later',
      icon: <ClockIcon />,
      tone: 'gold',
      onClick: () => onFilter({ readLater: true, favorite: false }),
    },
    {
      key: 'last',
      label: 'Last added',
      value: ago(stats.lastAdded?.at),
      note: stats.lastAdded?.domain || '—',
      icon: <SearchIcon />,
      tone: 'plain',
      small: true,
    },
  ];

  return (
    <div className="stat-cards">
      {cards.map((c) => {
        const Tag = c.onClick ? 'button' : 'div';
        return (
          <Tag
            key={c.key}
            className={`stat-card tone-${c.tone}${c.onClick ? ' clickable' : ''}`}
            onClick={c.onClick}
            type={c.onClick ? 'button' : undefined}
          >
            <span className="stat-icon" aria-hidden="true">
              {c.icon}
            </span>
            <span className="stat-body">
              <span className="stat-label">{c.label}</span>
              <span className={`stat-value${c.small ? ' small' : ''}`}>{c.value}</span>
              <span className="stat-note">{c.note}</span>
            </span>
          </Tag>
        );
      })}
    </div>
  );
}
