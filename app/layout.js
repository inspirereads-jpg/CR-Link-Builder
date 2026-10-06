import { Fraunces, Karla } from 'next/font/google';
import './globals.css';
import './scan-docs.css';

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

export const metadata = {
  title: 'CR7 — Chetans Dashbord',
  description: 'Personal link dashboard.',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable}`}>
      <body>{children}</body>
    </html>
  );
}
