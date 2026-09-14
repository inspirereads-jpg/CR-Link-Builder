import { NextResponse } from 'next/server';
import { fetchHtml, extractText, MAX_FULL_TEXT } from '@/lib/scrape';
import { getFullText, setFullText } from '@/lib/links';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// GET returns whatever full text is already stored, for reopening a bank
// entry without re-fetching the page. Small payload — one document, one field.
export async function GET(_request, { params }) {
  try {
    const link = await getFullText(params.id);
    return link
      ? NextResponse.json({ link })
      : NextResponse.json({ error: 'Not found' }, { status: 404 });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// POST is the "one click" action: fetch the page fresh, right now, and store
// the full article text. Plain HTTP + regex extraction — no model, no CLI, no
// cost, and it runs happily inside a Vercel function.
export async function POST(_request, { params }) {
  try {
    const existing = await getFullText(params.id);
    if (!existing) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }

    const { html, blocked, status } = await fetchHtml(existing.url);

    if (!html) {
      // Never overwrite a previously saved copy with emptiness — a transient
      // block is not evidence the earlier fetch was wrong.
      return NextResponse.json(
        {
          error: blocked
            ? status === 0
              ? 'That page timed out or refused the connection.'
              : `That site refused the request (HTTP ${status}).`
            : 'That URL did not return a web page.',
        },
        { status: 422 },
      );
    }

    const fullText = extractText(html, MAX_FULL_TEXT, { readable: true });
    if (!fullText) {
      return NextResponse.json(
        { error: 'The page loaded but had no readable article text.' },
        { status: 422 },
      );
    }

    const link = await setFullText(params.id, fullText);
    return NextResponse.json({ link });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
