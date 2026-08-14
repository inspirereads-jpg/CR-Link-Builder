import { NextResponse } from 'next/server';
import { deleteLink, setCategory, setNote, setFlag, requeue } from '@/lib/links';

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

// PATCH covers the three per-link edits: {category} sets a manual override,
// {note} saves your own annotation, {retry:true} requeues a failed link.
export async function PATCH(request, { params }) {
  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  }

  try {
    let link;
    if (body.retry) link = await requeue(params.id);
    else if (typeof body.note === 'string') link = await setNote(params.id, body.note);
    else if (typeof body.favorite === 'boolean') link = await setFlag(params.id, 'favorite', body.favorite);
    else if (typeof body.readLater === 'boolean') link = await setFlag(params.id, 'readLater', body.readLater);
    else link = await setCategory(params.id, body.category);

    return link
      ? NextResponse.json({ link })
      : NextResponse.json({ error: 'Not found or invalid category' }, { status: 400 });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
