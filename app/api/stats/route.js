import { NextResponse } from 'next/server';
import { getStats } from '@/lib/links';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    return NextResponse.json(await getStats());
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
