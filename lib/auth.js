// Single-user auth. No user table — one password in an env var, exchanged for
// an HMAC-signed cookie.
//
// Uses Web Crypto rather than node:crypto so the exact same code runs in
// Next.js middleware (Edge runtime) and in route handlers (Node runtime).

const COOKIE_NAME = 'linkdump_session';
const SESSION_DAYS = 30;

const encoder = new TextEncoder();

function toHex(buffer) {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function hmac(message, secret) {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return toHex(await crypto.subtle.sign('HMAC', key, encoder.encode(message)));
}

/** Length-independent comparison — no early return on first differing byte. */
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function getSecret() {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error('SESSION_SECRET is not set');
  return secret;
}

/** Compares hashes rather than the raw strings so length isn't leaked either. */
async function checkPassword(candidate) {
  const expected = process.env.APP_PASSWORD;
  if (!expected || typeof candidate !== 'string') return false;

  const secret = getSecret();
  const [a, b] = await Promise.all([hmac(candidate, secret), hmac(expected, secret)]);
  return safeEqual(a, b);
}

/**
 * Verify the Authorization header for the share-sheet ingest path.
 *
 * Exists because an Apple Shortcut is not a browser — it holds no session
 * cookie and cannot log in. This token is deliberately narrow: the middleware
 * accepts it for POST /api/links and nothing else, so a token lifted off a
 * phone can add junk links but can never read, edit or delete the collection.
 *
 * Compares HMACs rather than the raw strings, so neither the value nor its
 * length leaks through timing.
 */
async function checkIngestToken(header) {
  const expected = process.env.INGEST_TOKEN;
  if (!expected || typeof header !== 'string') return false;

  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) return false;

  const secret = getSecret();
  const [a, b] = await Promise.all([hmac(match[1].trim(), secret), hmac(expected, secret)]);
  return safeEqual(a, b);
}

async function createToken() {
  const expiry = Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000;
  const signature = await hmac(String(expiry), getSecret());
  return `${expiry}.${signature}`;
}

async function verifyToken(token) {
  if (typeof token !== 'string') return false;

  const dot = token.indexOf('.');
  if (dot === -1) return false;

  const expiry = token.slice(0, dot);
  const signature = token.slice(dot + 1);

  if (!/^\d+$/.test(expiry) || Number(expiry) < Date.now()) return false;

  return safeEqual(signature, await hmac(expiry, getSecret()));
}

const cookieOptions = {
  httpOnly: true,
  sameSite: 'lax',
  secure: process.env.NODE_ENV === 'production',
  path: '/',
  maxAge: SESSION_DAYS * 24 * 60 * 60,
};

module.exports = {
  COOKIE_NAME,
  checkPassword,
  checkIngestToken,
  createToken,
  verifyToken,
  cookieOptions,
};
