import { NextResponse } from 'next/server';
import { getDocs } from '@/lib/mongodb';
import { updateDoc, deleteDoc, getDocField } from '@/lib/docs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// The full document, including the raw scanned text that the list omits — used
// when a row is opened for editing.
export async function GET(_request, { params }) {
  try {
    const col = await getDocs();
    const doc = await getDocField(col, params.id, { image: 0 });
    return doc
      ? NextResponse.json({ doc })
      : NextResponse.json({ error: 'Not found' }, { status: 404 });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function PATCH(request, { params }) {
  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  }

  try {
    const col = await getDocs();
    const result = await updateDoc(col, params.id, body);
    return result.error
      ? NextResponse.json({ error: result.error }, { status: result.status || 400 })
      : NextResponse.json({ doc: result.doc });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function DELETE(_request, { params }) {
  try {
    const col = await getDocs();
    const ok = await deleteDoc(col, params.id);
    return ok
      ? NextResponse.json({ ok: true })
      : NextResponse.json({ error: 'Not found' }, { status: 404 });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
