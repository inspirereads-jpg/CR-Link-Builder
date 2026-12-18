'use client';

import { useEffect, useState } from 'react';

const THEMES = [
  ['poster', 'Forest & gold', 'Bold poster lettering and thick outlines'],
  ['classic', 'Classic', 'The original soft green look'],
];

// The look is remembered per device. layout.js applies it before the first
// paint; this only changes it.
export default function ThemePicker() {
  const [theme, setTheme] = useState('poster');

  useEffect(() => {
    setTheme(document.documentElement.dataset.theme === 'classic' ? 'classic' : 'poster');
  }, []);

  function choose(next) {
    document.documentElement.dataset.theme = next;
    setTheme(next);
    try {
      localStorage.setItem('cr7-theme', next);
    } catch {
      // Storage blocked (private window): the look still changes for this visit.
    }
  }

  return (
    <section className="settings-card theme-picker">
      <h3>Look</h3>
      <p className="settings-help">Saved on this device only, so your phone and PC can differ.</p>

      <div className="theme-options" role="group" aria-label="Look">
        {THEMES.map(([id, name, about]) => (
          <button key={id} className="theme-option" aria-pressed={theme === id} onClick={() => choose(id)}>
            <span className={`theme-swatch ${id}`} aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            <span>
              <strong>{name}</strong>
              <small>{about}</small>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}
