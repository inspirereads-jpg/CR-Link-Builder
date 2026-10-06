import { NextResponse } from 'next/server';
import { getDocs } from '@/lib/mongodb';
import { listDocs, docStats, createDoc } from '@/lib/docs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request) {
  const p = request.nextUrl.searchParams;

  try {
    const col = await getDocs();
    const today = p.get('today') || undefined;

    const [docs, stats] = await Promise.all([
      listDocs(col, {
        q: p.get('q') || undefined,
        category: p.get('category') || undefined,
        month: p.get('month') || undefined,
        status: p.get('status') || undefined,
        today,
      }),
      docStats(col, today),
    ]);

    return NextResponse.json({ docs, stats });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  }

  try {
    const col = await getDocs();
    const result = await createDoc(col, body);
    return result.error
      ? NextResponse.json({ error: result.error }, { status: 400 })
      : NextResponse.json({ doc: result.doc }, { status: 201 });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
