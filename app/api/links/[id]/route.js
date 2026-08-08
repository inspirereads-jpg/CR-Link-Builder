import { NextResponse } from 'next/server';
import { deleteLink, setCategory, requeue } from '@/lib/links';

export const runtime = 'nodejs';

export async function DELETE(_request, { params }) {
  try {
    const ok = await deleteLink(params.id);
    return ok
      ? NextResponse.json({ ok: true })
      : NextResponse.json({ error: 'Not found' }, { status: 404 });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// PATCH does double duty: {category} sets a manual override, {retry:true}
// pushes a failed link back onto the worker queue.
export async function PATCH(request, { params }) {
  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  }

  try {
    const link = body.retry
      ? await requeue(params.id)
      : await setCategory(params.id, body.category);

    return link
      ? NextResponse.json({ link })
      : NextResponse.json({ error: 'Not found or invalid category' }, { status: 400 });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
