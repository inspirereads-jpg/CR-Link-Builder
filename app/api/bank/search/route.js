import { NextResponse } from 'next/server';
import { getLinks } from '@/lib/mongodb';
import { splitParagraphs, searchParagraphs, queryWords } from '@/lib/paragraphs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Per-article and overall caps, so a broad one-word query returns the best
// matches rather than dumping every saved paragraph on screen.
const PER_LINK_LIMIT = 3;
const TOTAL_LIMIT = 40;

export async function GET(request) {
  const q = request.nextUrl.searchParams.get('q') || '';
  const words = queryWords(q);

  if (words.length === 0) {
    return NextResponse.json({ results: [], searched: 0 });
  }

  try {
    const links = await getLinks();

    // Narrow to documents whose full text contains every query word
    // somewhere, before paying to split and scan any of them paragraph by
    // paragraph — the AND-of-regexes is cheap next to that.
    const filter = {
      category: 'Astrology',
      hasFullText: true,
      $and: words.map((w) => ({ fullText: new RegExp(escapeRegex(w), 'i') })),
    };

    const [docs, searched] = await Promise.all([
      links
        .find(filter, { projection: { title: 1, url: 1, domain: 1, zodiac: 1, fullText: 1 } })
        .limit(60)
        .toArray(),
      links.countDocuments({ category: 'Astrology', hasFullText: true }),
    ]);

    const results = [];
    for (const doc of docs) {
      const hits = searchParagraphs(splitParagraphs(doc.fullText), q);

      for (const hit of hits.slice(0, PER_LINK_LIMIT)) {
        results.push({
          linkId: String(doc._id),
          title: doc.title,
          url: doc.url,
          domain: doc.domain,
          zodiac: doc.zodiac,
          paragraph: hit.paragraph,
          exact: hit.exact,
        });
      }
    }

    results.sort((a, b) => Number(b.exact) - Number(a.exact));

    // `searched` tells the UI how many articles were even eligible — a query
    // that comes back empty because only 3 links have been fetched so far
    // should not look the same as one that searched 140 and found nothing.
    return NextResponse.json({ results: results.slice(0, TOTAL_LIMIT), searched });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
