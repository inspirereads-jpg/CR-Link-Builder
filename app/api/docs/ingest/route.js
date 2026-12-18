import { NextResponse } from 'next/server';
import { getDocs } from '@/lib/mongodb';
import { createDoc } from '@/lib/docs';
import { planIngest, UNKNOWN_VENDOR } from '@/lib/ingest';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Reached from the iPhone Shortcut with the add-only INGEST_TOKEN (see
// middleware.js). It can create documents and nothing else: no reading, no
// editing, no deleting. Everything it creates is flagged "needs review".

// Vercel rejects request bodies over about 4.5MB anyway; refuse earlier and
// say why, rather than let the platform return an unexplained error.
const MAX_BODY_BYTES = 4 * 1024 * 1024;

/**
 * Shortcuts can send the same data three different ways depending on how the
 * "Request Body" is set, and the error for getting it wrong is silent. Accept
 * all of them rather than make the setup fragile.
 */
async function readPayload(request) {
  const type = (request.headers.get('content-type') || '').toLowerCase();

  if (type.includes('application/json')) return request.json();

  if (type.includes('multipart/form-data') || type.includes('application/x-www-form-urlencoded')) {
    const form = await request.formData();
    const payload = {};

    for (const [key, value] of form.entries()) {
      if (typeof value === 'string') payload[key] = value;
      else if (value && typeof value.arrayBuffer === 'function') {
        // A photo attached as a file rather than as base64 text.
        payload[key] = Buffer.from(await value.arrayBuffer()).toString('base64');
      }
    }
    return payload;
  }

  // A bare text body: just the extracted text, nothing else.
  return { text: await request.text() };
}

export async function POST(request) {
  const length = Number(request.headers.get('content-length') || 0);
  if (length > MAX_BODY_BYTES) {
    return NextResponse.json(
      { ok: false, error: 'That is too large. Resize the photo to about 1400 pixels wide before sending it.' },
      { status: 413 },
    );
  }

  let payload;
  try {
    payload = await readPayload(request);
  } catch {
    return NextResponse.json({ ok: false, error: 'Could not read what was sent.' }, { status: 400 });
  }

  const plan = planIngest(payload);
  if (plan.error) return NextResponse.json({ ok: false, error: plan.error }, { status: 400 });

  try {
    const col = await getDocs();
    const light = { projection: { image: 0, rawText: 0 } };

    // The same scan sent twice — a retry, a double tap — is one document.
    const same = await col.findOne({ textHash: plan.extras.textHash }, light);
    if (same) {
      return NextResponse.json({
        ok: true,
        duplicate: true,
        id: String(same._id),
        summary: `${same.vendor} — already saved`,
      });
    }

    // A different reading of the same paper (Apple's reader rarely returns
    // identical text twice) still shares vendor, number and amount. Saved
    // anyway, flagged, so a real second invoice is never lost.
    let possibleDuplicateOf = null;
    const { vendor, invoiceNo, amount } = plan.input;
    if (vendor !== UNKNOWN_VENDOR && invoiceNo && typeof amount === 'number') {
      const twin = await col.findOne({ vendor, invoiceNo, amount }, light);
      if (twin) possibleDuplicateOf = String(twin._id);
    }

    const result = await createDoc(col, plan.input, {
      ...plan.extras,
      ...(possibleDuplicateOf ? { possibleDuplicateOf } : {}),
    });
    if (result.error) return NextResponse.json({ ok: false, error: result.error }, { status: 400 });

    return NextResponse.json(
      {
        ok: true,
        duplicate: false,
        possibleDuplicate: Boolean(possibleDuplicateOf),
        id: result.doc._id,
        needsReview: true,
        identified: plan.identified,
        // One line, ready to drop straight into "Show Notification".
        summary: `Saved: ${plan.summary}${possibleDuplicateOf ? ' (looks like one you already have)' : ''}`,
      },
      { status: 201 },
    );
  } catch {
    return NextResponse.json({ ok: false, error: 'Could not save that right now. Try again.' }, { status: 500 });
  }
}
