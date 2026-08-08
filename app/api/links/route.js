import { NextResponse } from 'next/server';
import { listLinks, addLinks } from '@/lib/links';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request) {
  const params = request.nextUrl.searchParams;

  try {
    const links = await listLinks({
      category: params.get('category') || undefined,
      zodiac: params.get('zodiac') || undefined,
      q: params.get('q') || undefined,
      page: params.get('page') || 0,
    });
    return NextResponse.json({ links });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(request) {
  let text;
  try {
    ({ text } = await request.json());
  } catch {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  }

  if (typeof text !== 'string' || !text.trim()) {
    return NextResponse.json({ error: 'Nothing to save' }, { status: 400 });
  }

  try {
    // Saves as `pending` and returns immediately. The worker does the rest.
    return NextResponse.json(await addLinks(text));
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
