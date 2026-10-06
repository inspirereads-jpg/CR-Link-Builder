import { NextResponse } from 'next/server';
import { getSettingsCol } from '@/lib/mongodb';
import { getSettingsDoc, validateKey } from '@/lib/settings';
import { checkKey } from '@/lib/openrouter';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Checks a key with OpenRouter. Free to call and not counted against the free
// models' daily allowance. With a key in the body it tests that one (so a
// pasted key can be checked before saving); otherwise it tests the saved one.
export async function POST(request) {
  let body = {};
  try {
    body = await request.json();
  } catch {
    /* an empty body means "test the saved key" */
  }

  try {
    let key = '';

    if (body && body.openrouterKey) {
      const v = validateKey(body.openrouterKey);
      if (!v.ok) return NextResponse.json({ ok: false, reason: v.error });
      key = v.value;
    } else {
      const doc = await getSettingsDoc(await getSettingsCol());
      key = doc.openrouterKey || process.env.OPENROUTER_API_KEY || '';
    }

    return NextResponse.json(await checkKey(key));
  } catch {
    return NextResponse.json({ ok: false, reason: 'Could not run the check.' }, { status: 500 });
  }
}
