import { Archivo, Fraunces, Karla, Londrina_Solid } from 'next/font/google';
import './globals.css';
import './scan-docs.css';
import './theme-poster.css';

// Fraunces for display — a soft, slightly wonky serif that carries the almanac
// tone. Karla for UI text: open apertures and a bit of character, and it stays
// legible at the small sizes the link list needs.
const display = Fraunces({
  subsets: ['latin'],
  weight: ['400', '600', '700'],
  style: ['normal', 'italic'],
  variable: '--font-display',
  display: 'swap',
});

const body = Karla({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-body',
  display: 'swap',
});

// The poster theme's pair. Not preloaded: a device set to Classic never
// downloads them.
const poster = Londrina_Solid({
  subsets: ['latin'],
  weight: ['400', '900'],
  variable: '--font-poster',
  display: 'swap',
  preload: false,
});

const posterBody = Archivo({
  subsets: ['latin'],
  variable: '--font-poster-body',
  display: 'swap',
  preload: false,
});

// Runs before the first paint, so a device set to Classic never flashes the
// poster look. ThemePicker.js writes the same key.
const applyTheme =
  "try{if(localStorage.getItem('cr7-theme')==='classic')document.documentElement.dataset.theme='classic'}catch(e){}";

export const metadata = {
  title: 'CR7 — Chetans Dashbord',
  description: 'Personal link dashboard.',
};

export default function RootLayout({ children }) {
  return (
    <html
      lang="en"
      data-theme="poster"
      className={`${display.variable} ${body.variable} ${poster.variable} ${posterBody.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: applyTheme }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
