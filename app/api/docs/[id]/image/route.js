import { NextResponse } from 'next/server';
import { getDocs } from '@/lib/mongodb';
import { getDocField } from '@/lib/docs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Serves the stored photo as a real image so it can go in an <img> tag and be
// cached by the browser, rather than shipping base64 inside every JSON list.
// Behind the same login cookie as everything else.
export async function GET(_request, { params }) {
  try {
    const col = await getDocs();
    const doc = await getDocField(col, params.id, { image: 1 });
    const match = doc && typeof doc.image === 'string' && doc.image.match(/^data:image\/jpeg;base64,(.+)$/);

    if (!match) return NextResponse.json({ error: 'No image' }, { status: 404 });

    return new NextResponse(Buffer.from(match[1], 'base64'), {
      headers: {
        'Content-Type': 'image/jpeg',
        // Private: a financial document must never sit in a shared cache.
        'Cache-Control': 'private, max-age=86400',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
