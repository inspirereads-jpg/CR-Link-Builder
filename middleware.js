import { NextResponse } from 'next/server';
import { COOKIE_NAME, verifyToken } from './lib/auth';

// Everything is private. The matcher below excludes the login page, the login
// endpoint and static assets; every other route lands here and needs a valid
// signed cookie.
export async function middleware(request) {
  const token = request.cookies.get(COOKIE_NAME)?.value;

  // A missing SESSION_SECRET throws here. Falling through to the login page
  // beats a bare 500 on every route: /api/login surfaces the real message.
  let valid = false;
  try {
    valid = await verifyToken(token);
  } catch {
    valid = false;
  }

  if (valid) return NextResponse.next();

  // API callers get a status they can act on; browsers get redirected.
  if (request.nextUrl.pathname.startsWith('/api/')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  return NextResponse.redirect(new URL('/login', request.url));
}

export const config = {
  matcher: ['/((?!login|api/login|_next/static|_next/image|favicon.ico).*)'],
};
