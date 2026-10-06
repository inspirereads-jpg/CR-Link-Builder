import { NextResponse } from 'next/server';
import { getDocs } from '@/lib/mongodb';
import { getDocField, buildIcs } from '@/lib/docs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// A calendar event for the due date. iPhone Safari recognises text/calendar and
// offers "Add to Calendar" directly, and the alerts live in the phone's own
// Calendar, so they fire whether or not this server is reachable that day.
export async function GET(_request, { params }) {
  try {
    const col = await getDocs();
    const doc = await getDocField(col, params.id, { image: 0, rawText: 0 });
    const ics = doc && buildIcs(doc);

    if (!ics) {
      return NextResponse.json({ error: 'This document has no due date.' }, { status: 404 });
    }

    const safeName = (doc.vendor || 'bill').replace(/[^\w-]+/g, '-').slice(0, 40);

    return new NextResponse(ics, {
      headers: {
        'Content-Type': 'text/calendar; charset=utf-8',
        'Content-Disposition': `inline; filename="due-${safeName}.ics"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
