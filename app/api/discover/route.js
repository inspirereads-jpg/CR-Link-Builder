import { NextResponse } from 'next/server';
import { fetchHtml, extractMetadata } from '@/lib/scrape';
import { discoverLinks } from '@/lib/discover';
import { normalizeUrl } from '@/lib/url';
import { getLinks } from '@/lib/mongodb';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request) {
  let url;
  try {
    ({ url } = await request.json());
  } catch {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  }

  const target = normalizeUrl(url);
  if (!target) {
    return NextResponse.json({ error: "That doesn't look like a link." }, { status: 400 });
  }

  try {
    const { html, finalUrl, blocked, status } = await fetchHtml(target);

    if (blocked) {
      return NextResponse.json(
        {
          error:
            status === 0
              ? 'That page timed out or refused the connection.'
              : `That site refused the request (HTTP ${status}). Instagram, Threads and X block automated fetches.`,
        },
        { status: 422 },
      );
    }

    if (!html) {
      return NextResponse.json({ error: 'That URL did not return a web page.' }, { status: 422 });
    }

    // Resolve against where redirects actually landed, not what was typed.
    const candidates = discoverLinks(html, finalUrl);

    // Mark what's already saved so you don't wade through duplicates.
    let known = new Set();
    if (candidates.length) {
      const links = await getLinks();
      const existing = await links
        .find({ url: { $in: candidates.map((c) => c.url) } }, { projection: { url: 1 } })
        .toArray();
      known = new Set(existing.map((d) => d.url));
    }

    return NextResponse.json({
      source: { url: finalUrl, title: extractMetadata(html).title },
      candidates: candidates.map((c) => ({ ...c, saved: known.has(c.url) })),
    });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
