import { NextResponse } from 'next/server';
import { getDocs } from '@/lib/mongodb';
import { listDocs, toCsv } from '@/lib/docs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// CSV of whatever the table is currently showing — same filters, same rows.
// Served as an attachment by the server because a client-side blob download is
// unreliable on iOS Safari.
export async function GET(request) {
  const p = request.nextUrl.searchParams;

  try {
    const col = await getDocs();
    const docs = await listDocs(col, {
      q: p.get('q') || undefined,
      category: p.get('category') || undefined,
      month: p.get('month') || undefined,
      status: p.get('status') || undefined,
      today: p.get('today') || undefined,
    });

    const stamp = new Date().toISOString().slice(0, 10);

    return new NextResponse(toCsv(docs), {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="cr7-docs-${stamp}.csv"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
