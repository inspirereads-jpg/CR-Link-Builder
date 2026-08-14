// Inline SVG rather than an icon font or package: eleven small glyphs don't
// justify a dependency, and inline paths inherit currentColor so they follow
// the nav's active/hover states for free.

const base = {
  width: 17,
  height: 17,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.7,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
};

const PATHS = {
  Dev: <path key="a" d="m8 6-6 6 6 6M16 6l6 6-6 6" />,
  AI: [
    <path key="a" d="M12 3v4M12 17v4M4.9 7.5l2.8 2.8M16.3 13.7l2.8 2.8M3 12h4M17 12h4M4.9 16.5l2.8-2.8M16.3 10.3l2.8-2.8" />,
    <circle key="b" cx="12" cy="12" r="2.4" />,
  ],
  Design: <path key="a" d="M12 19l7-7-4-4-7 7-1 5 5-1zM15 8l1-1a2 2 0 0 1 3 3l-1 1" />,
  Business: [
    <rect key="a" x="2.5" y="7" width="19" height="13" rx="2" />,
    <path key="b" d="M8.5 7V5.5a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2V7" />,
  ],
  Video: [
    <rect key="a" x="2.5" y="4.5" width="19" height="15" rx="2.5" />,
    <path key="b" d="M10.5 9.2v5.6l4.6-2.8z" />,
  ],
  Reading: <path key="a" d="M3 5.5h6a3 3 0 0 1 3 3v10a2.4 2.4 0 0 0-2.4-2.4H3zM21 5.5h-6a3 3 0 0 0-3 3v10a2.4 2.4 0 0 1 2.4-2.4H21z" />,
  Tools: <path key="a" d="M15 6.5a4 4 0 0 0 5.2 5.2l-8 8a2.3 2.3 0 0 1-3.3-3.3l8-8A4 4 0 0 0 15 6.5zM6.5 17.5h.01" />,
  Finance: [
    <circle key="a" cx="12" cy="12" r="9" />,
    <path key="b" d="M12 6.8v10.4M14.6 9.4a2.6 2.6 0 0 0-2.6-1.3h-.4a2.2 2.2 0 0 0 0 4.4h.8a2.2 2.2 0 0 1 0 4.4h-.4a2.6 2.6 0 0 1-2.6-1.3" />,
  ],
  Personal: [
    <circle key="a" cx="12" cy="8.5" r="3.6" />,
    <path key="b" d="M4.8 20a7.2 7.2 0 0 1 14.4 0" />,
  ],
  Astrology: <path key="a" d="M12 2.8l2.4 6.1 6.1 2.4-6.1 2.4L12 19.8l-2.4-6.1L3.5 11.3l6.1-2.4z" />,
  Other: [
    <circle key="a" cx="12" cy="12" r="9" />,
    <path key="b" d="M8 12h.01M12 12h.01M16 12h.01" />,
  ],
  Everything: [
    <rect key="a" x="3.5" y="3.5" width="7" height="7" rx="1.6" />,
    <rect key="b" x="13.5" y="3.5" width="7" height="7" rx="1.6" />,
    <rect key="c" x="3.5" y="13.5" width="7" height="7" rx="1.6" />,
    <rect key="d" x="13.5" y="13.5" width="7" height="7" rx="1.6" />,
  ],
};

export function CategoryIcon({ name }) {
  const path = PATHS[name] || PATHS.Other;
  return <svg {...base}>{path}</svg>;
}

export function LogoMark() {
  return (
    <svg {...base} width="27" height="27" strokeWidth={1.8}>
      <path d="M10 13.5a4.2 4.2 0 0 0 6.2.5l2.6-2.6a4.2 4.2 0 0 0-6-6l-1.5 1.5" />
      <path d="M14 10.5a4.2 4.2 0 0 0-6.2-.5l-2.6 2.6a4.2 4.2 0 0 0 6 6l1.5-1.5" />
    </svg>
  );
}

export function SearchIcon() {
  return (
    <svg {...base} width="16" height="16">
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.6-3.6" />
    </svg>
  );
}

export function NoteIcon() {
  return (
    <svg {...base} width="15" height="15">
      <path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0l-7.2-7.2A2 2 0 0 1 2.8 12V4.8A2 2 0 0 1 4.8 2.8H12a2 2 0 0 1 1.4.6l7.2 7.2a2 2 0 0 1 0 2.8z" />
      <path d="M7.5 7.5h.01" />
    </svg>
  );
}

export function ListIcon() {
  return (
    <svg {...base} width="16" height="16">
      <path d="M8.5 6h12M8.5 12h12M8.5 18h12M3.5 6h.01M3.5 12h.01M3.5 18h.01" />
    </svg>
  );
}

export function GridIcon() {
  return (
    <svg {...base} width="16" height="16">
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.6" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.6" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.6" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="1.6" />
    </svg>
  );
}

export function StarIcon({ filled = false }) {
  return (
    <svg {...base} width="15" height="15" fill={filled ? 'currentColor' : 'none'}>
      <path d="M12 3.6l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z" />
    </svg>
  );
}

export function ClockIcon() {
  return (
    <svg {...base} width="15" height="15">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5.3l3.3 2" />
    </svg>
  );
}

export function TrendIcon() {
  return (
    <svg {...base} width="15" height="15">
      <path d="M3 16.5l5.5-5.5 3.5 3.5L21 5" />
      <path d="M15.5 5H21v5.5" />
    </svg>
  );
}

export function LinkIcon() {
  return (
    <svg {...base} width="22" height="22">
      <path d="M10 13.5a4.2 4.2 0 0 0 6.2.5l2.6-2.6a4.2 4.2 0 0 0-6-6l-1.5 1.5" />
      <path d="M14 10.5a4.2 4.2 0 0 0-6.2-.5l-2.6 2.6a4.2 4.2 0 0 0 6 6l1.5-1.5" />
    </svg>
  );
}
