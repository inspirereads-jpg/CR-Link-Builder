// OpenRouter client, restricted to free models.
//
// Free models are unreliable by nature: they get rate-limited upstream (429),
// time out, or return nothing. Probing five of them returned two clean answers
// and three instant 429s, so nothing here assumes one model will answer. A
// request walks an ordered chain of free models and only fails when every one
// of them has.
//
// The network call is injectable (`fetchImpl`), so the fallback logic is
// tested without touching the network.

const ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';
const MODELS_ENDPOINT = 'https://openrouter.ai/api/v1/models';
const KEY_ENDPOINT = 'https://openrouter.ai/api/v1/key';

// Tried in this order unless Settings names a preferred one. Verified against
// the live catalogue and the real categorization prompt; model ids do get
// retired, which is why the chain is long and Settings can reorder it.
// Free tiers come and go — on 2026-11-18 three of the previous five had been
// withdrawn — so the worker also checks the live list each run (liveChain).
const DEFAULT_FREE_MODELS = [
  'google/gemma-4-31b-it:free',
  'nvidia/nemotron-3.5-lightning:free',
  'nvidia/nemotron-3-ultra-550b-a55b:free',
  'google/gemma-4-26b-a4b-it:free',
  'inclusionai/ling-3.2-flash:free',
];

const ATTEMPT_TIMEOUT_MS = 75_000;

/**
 * Free means the ":free" tag, and nothing else. Zero-priced models exist
 * without it, but the live catalogue showed those include a music generator
 * and preview models that can start charging — only the explicit tag is a
 * promise that the model is free.
 */
function isFreeModelId(id) {
  return (
    typeof id === 'string' &&
    /^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._:-]*:free$/.test(id) &&
    !/safety|guard|embed|moderation|image|audio|tts|whisper|lyria/i.test(id)
  );
}

/** From the live catalogue: free, text-in text-out chat models, sorted by id. */
function selectFreeModels(catalogue) {
  const list = Array.isArray(catalogue) ? catalogue : [];

  return list
    .filter((m) => {
      if (!m || !isFreeModelId(m.id)) return false;
      const out = m.architecture && m.architecture.output_modalities;
      return !Array.isArray(out) || (out.length > 0 && out.every((x) => x === 'text'));
    })
    .map((m) => ({ id: m.id, name: m.name || m.id, context: m.context_length || null }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

/** The chain to walk: the preferred model first, then the defaults, no repeats. */
function modelChain(preferred, extra = []) {
  const seen = new Set();
  return [preferred, ...extra, ...DEFAULT_FREE_MODELS].filter((id) => {
    if (!isFreeModelId(id) || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

/**
 * Fit a chain to what OpenRouter offers for free right now: drop models that
 * are no longer free (trying them only wastes a request), then top up from the
 * live list so a run never starts with fewer than `max` to try. If the live
 * list could not be fetched (empty), the chain is returned unchanged.
 */
function liveChain(chain, liveIds, max = 6) {
  const live = (Array.isArray(liveIds) ? liveIds : []).filter(isFreeModelId);
  if (live.length === 0) return chain;

  const available = new Set(live);
  const kept = chain.filter((id) => available.has(id));
  const extra = live.filter((id) => !kept.includes(id));
  return [...kept, ...extra].slice(0, Math.max(max, kept.length));
}

class OpenRouterError extends Error {
  constructor(kind, message, status) {
    super(message);
    this.name = 'OpenRouterError';
    this.kind = kind; // rate-limit | timeout | server | gone | empty | rejected | auth | credits | network | other
    this.status = status;
  }
}

/** Auth and credit failures are the same for every model, so retrying is pointless. */
const SYSTEMIC = new Set(['auth', 'credits']);

function classify(status, body) {
  if (status === 401 || status === 403) return 'auth';
  if (status === 402) return 'credits';
  if (status === 404) return 'gone';
  if (status === 408) return 'timeout';
  if (status === 429) return 'rate-limit';
  if (status >= 500) return 'server';
  // OpenRouter often returns HTTP 200 with the provider's error in the body.
  const code = body && body.error && body.error.code;
  if (code === 429) return 'rate-limit';
  if (code === 402) return 'credits';
  if (code === 401 || code === 403) return 'auth';
  return 'other';
}

/** Pull the reply text out of a chat-completions body, tolerating odd shapes. */
function extractContent(body) {
  const message = body && body.choices && body.choices[0] && body.choices[0].message;
  if (!message) return '';

  const { content } = message;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((part) => (typeof part === 'string' ? part : (part && part.text) || '')).join('');
  }
  return '';
}

/** A short, key-free description of an error body for logs and the UI. */
function describeError(body) {
  const e = body && body.error;
  if (!e) return '';
  const raw = (e.metadata && e.metadata.raw) || e.message || '';
  return String(raw).replace(/sk-or-[A-Za-z0-9_-]+/g, 'sk-or-…').slice(0, 140);
}

/**
 * One request to one model. Throws OpenRouterError; never returns an error
 * object, and never includes the key in a message.
 */
async function chat({ key, model, prompt, timeoutMs = ATTEMPT_TIMEOUT_MS, fetchImpl = fetch }) {
  if (!key) throw new OpenRouterError('auth', 'No OpenRouter key is set.', 0);
  if (!isFreeModelId(model)) {
    // The guard that makes "free models only" a rule rather than a habit.
    throw new OpenRouterError('rejected', `Refusing "${model}": only ":free" models are allowed.`, 0);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let res;
  try {
    res = await fetchImpl(ENDPOINT, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        'X-Title': 'CR7 link dashboard',
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0,
        max_tokens: 3000,
      }),
    });
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new OpenRouterError('timeout', `timed out after ${Math.round(timeoutMs / 1000)}s`, 0);
    }
    throw new OpenRouterError('network', 'network error reaching OpenRouter', 0);
  } finally {
    clearTimeout(timer);
  }

  const body = await res.json().catch(() => ({}));

  if (!res.ok || (body && body.error)) {
    const kind = classify(res.status, body);
    const detail = describeError(body);
    throw new OpenRouterError(kind, `${kind}${detail ? `: ${detail}` : ''}`, res.status);
  }

  const text = extractContent(body);
  if (!text.trim()) throw new OpenRouterError('empty', 'the model returned no text', res.status);

  return { text, model };
}

/**
 * Walk the chain until a model both answers and `accept`s its own answer.
 *
 * `accept` lets the caller reject a reply that arrived but is useless (not
 * parseable as the requested JSON), which counts as a failure of that model
 * and moves on to the next rather than ending the run.
 */
async function chatWithFallback({ key, models, prompt, accept, timeoutMs, fetchImpl, onAttempt }) {
  const failures = [];

  for (const model of models) {
    try {
      const result = await chat({ key, model, prompt, timeoutMs, fetchImpl });

      if (accept && !accept(result.text)) {
        throw new OpenRouterError('unusable', 'its reply could not be read as the requested JSON', 200);
      }

      if (onAttempt) onAttempt({ model, ok: true });
      return result;
    } catch (err) {
      if (!(err instanceof OpenRouterError)) throw err;

      if (SYSTEMIC.has(err.kind)) {
        const why =
          err.kind === 'auth'
            ? 'OpenRouter rejected the key. Check or replace it in Settings.'
            : 'OpenRouter says this account is out of credits for that request.';
        throw new OpenRouterError(err.kind, why, err.status);
      }

      failures.push(`${model} — ${err.message}`);
      if (onAttempt) onAttempt({ model, ok: false, reason: err.message });
    }
  }

  throw new OpenRouterError(
    'exhausted',
    `Every free model failed (${failures.length}). They are often busy; try again in a few minutes.\n  ${failures.join('\n  ')}`,
    0,
  );
}

/** Live list of free models, for the Settings dropdown. Public — needs no key. */
async function fetchFreeModels(fetchImpl = fetch) {
  const res = await fetchImpl(MODELS_ENDPOINT);
  if (!res.ok) throw new Error(`model list unavailable (HTTP ${res.status})`);
  const { data } = await res.json();
  return selectFreeModels(data);
}

/**
 * Ask OpenRouter about a key. This endpoint costs nothing and does not count
 * against the free models' daily request allowance.
 */
async function checkKey(key, fetchImpl = fetch) {
  if (!key) return { ok: false, reason: 'No key is set.' };

  let res;
  try {
    res = await fetchImpl(KEY_ENDPOINT, { headers: { Authorization: `Bearer ${key}` } });
  } catch {
    return { ok: false, reason: 'Could not reach OpenRouter.' };
  }

  if (res.status === 401 || res.status === 403) return { ok: false, reason: 'OpenRouter rejected this key.' };
  if (!res.ok) return { ok: false, reason: `OpenRouter returned HTTP ${res.status}.` };

  const { data = {} } = await res.json().catch(() => ({}));
  return {
    ok: true,
    label: data.label || '',
    freeTier: Boolean(data.is_free_tier),
    usage: typeof data.usage === 'number' ? data.usage : null,
  };
}

module.exports = {
  DEFAULT_FREE_MODELS,
  liveChain,
  ATTEMPT_TIMEOUT_MS,
  OpenRouterError,
  isFreeModelId,
  selectFreeModels,
  modelChain,
  classify,
  extractContent,
  chat,
  chatWithFallback,
  fetchFreeModels,
  checkKey,
};
