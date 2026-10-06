import { NextResponse } from 'next/server';
import { fetchFreeModels, DEFAULT_FREE_MODELS } from '@/lib/openrouter';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// The free-model catalogue changes often, so the dropdown is built from
// OpenRouter's live list rather than a hardcoded one. The list is public, so
// no key is involved. Cached briefly so opening Settings doesn't hit it twice.
let cache = { at: 0, models: null };
const TTL_MS = 10 * 60 * 1000;

export async function GET() {
  if (cache.models && Date.now() - cache.at < TTL_MS) {
    return NextResponse.json({ models: cache.models, live: true });
  }

  try {
    const models = await fetchFreeModels();
    if (models.length > 0) {
      cache = { at: Date.now(), models };
      return NextResponse.json({ models, live: true });
    }
  } catch {
    /* fall through to the built-in list */
  }

  // OpenRouter unreachable: still offer the known-good defaults.
  return NextResponse.json({
    models: DEFAULT_FREE_MODELS.map((id) => ({ id, name: id, context: null })),
    live: false,
  });
}
