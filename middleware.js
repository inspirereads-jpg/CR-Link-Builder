import { NextResponse } from 'next/server';
import { COOKIE_NAME, checkIngestToken, verifyToken } from './lib/auth';

// The one route a bearer token may reach. Kept as an exact method+path pair
// rather than a prefix so the token can never widen to reading, editing or
// deleting links — those still require a real session.
const INGEST_METHOD = 'POST';
const INGEST_PATH = '/api/links';

// Everything is private. The matcher below excludes the login page, the login
// endpoint and static assets; every other route lands here and needs either a
// valid signed cookie or, for share-sheet saves only, the ingest token.
export async function middleware(request) {
  const { pathname } = request.nextUrl;

  // A missing SESSION_SECRET throws inside both checks. Falling through to the
  // login page beats a bare 500 on every route: /api/login surfaces the real
  // message.
  try {
    if (await verifyToken(request.cookies.get(COOKIE_NAME)?.value)) {
      return NextResponse.next();
    }

    if (request.method === INGEST_METHOD && pathname === INGEST_PATH) {
      if (await checkIngestToken(request.headers.get('authorization'))) {
        return NextResponse.next();
      }
    }
  } catch {
    // fall through to the unauthorized handling below
  }

  // API callers get a status they can act on; browsers get redirected.
  if (pathname.startsWith('/api/')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  return NextResponse.redirect(new URL('/login', request.url));
}

export const config = {
  matcher: ['/((?!login|api/login|_next/static|_next/image|favicon.ico).*)'],
};
