import { NextResponse } from 'next/server';
import { getSettingsCol } from '@/lib/mongodb';
import { getSettingsDoc, saveSettings, publicView } from '@/lib/settings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Everything here is behind the login cookie (middleware). The key is
// write-only: GET returns a masked hint and a flag, never the key itself.

export async function GET() {
  try {
    const doc = await getSettingsDoc(await getSettingsCol());
    return NextResponse.json({ settings: publicView(doc) });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function PUT(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  }

  try {
    const result = await saveSettings(await getSettingsCol(), body);
    return result.error
      ? NextResponse.json({ error: result.error }, { status: 400 })
      : NextResponse.json({ settings: publicView(result.doc) });
  } catch (err) {
    // The message can mention a field but never carries the submitted key.
    return NextResponse.json({ error: 'Could not save settings.' }, { status: 500 });
  }
}
