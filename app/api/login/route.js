import { NextResponse } from 'next/server';
import { COOKIE_NAME, checkPassword, createToken, cookieOptions } from '@/lib/auth';

export const runtime = 'nodejs';

export async function POST(request) {
  let password;
  try {
    ({ password } = await request.json());
  } catch {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  }

  if (!(await checkPassword(password))) {
    // Deliberately vague and slightly delayed — this endpoint is public.
    await new Promise((r) => setTimeout(r, 400));
    return NextResponse.json({ error: 'Wrong password' }, { status: 401 });
  }

  const response = NextResponse.json({ ok: true });
  response.cookies.set(COOKIE_NAME, await createToken(), cookieOptions);
  return response;
}
