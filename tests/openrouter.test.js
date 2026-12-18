const {
  DEFAULT_FREE_MODELS,
  OpenRouterError,
  isFreeModelId,
  selectFreeModels,
  modelChain,
  classify,
  extractContent,
  chat,
  chatWithFallback,
  checkKey,
} = require('../lib/openrouter');

const KEY = 'sk-or-v1-0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

/** A fake fetch that answers per model, in the shapes OpenRouter really uses. */
function fakeFetch(byModel) {
  const calls = [];
  const impl = async (_url, init) => {
    const { model } = JSON.parse(init.body);
    calls.push(model);
    const r = byModel[model];
    if (r === 'abort') {
      const e = new Error('aborted');
      e.name = 'AbortError';
      throw e;
    }
    if (r === 'network') throw new Error('socket hang up');
    return {
      ok: r.status >= 200 && r.status < 300,
      status: r.status,
      json: async () => r.body,
    };
  };
  impl.calls = calls;
  return impl;
}

const okBody = (text) => ({ choices: [{ message: { content: text } }] });
const A = 'vendor-a/model-a:free';
const B = 'vendor-b/model-b:free';
const C = 'vendor-c/model-c:free';

describe('isFreeModelId', () => {
  test('accepts the :free convention', () => {
    expect(isFreeModelId('nvidia/nemotron-3-super-120b-a12b:free')).toBe(true);
    expect(isFreeModelId('google/gemma-4-31b-it:free')).toBe(true);
  });

  test('rejects anything without the explicit tag, even if it is priced at zero', () => {
    expect(isFreeModelId('inclusionai/ling-3.1-flash')).toBe(false);
    expect(isFreeModelId('stealth/space-bunny-alpha')).toBe(false);
    expect(isFreeModelId('anthropic/claude-sonnet-5')).toBe(false);
  });

  test('rejects free-tagged models that are not chat models', () => {
    expect(isFreeModelId('nvidia/nemotron-3.5-content-safety:free')).toBe(false);
    expect(isFreeModelId('google/lyria-3-pro:free')).toBe(false);
  });

  test('rejects junk and injection attempts', () => {
    for (const bad of ['', null, undefined, 42, 'nofree', ':free', 'a/b:free ', 'a/b:free\nanthropic/x', '../x:free']) {
      expect(isFreeModelId(bad)).toBe(false);
    }
  });
});

describe('selectFreeModels', () => {
  const catalogue = [
    { id: 'b/two:free', name: 'Two', context_length: 8000, architecture: { output_modalities: ['text'] } },
    { id: 'a/one:free', name: 'One', context_length: 32000, architecture: { output_modalities: ['text'] } },
    { id: 'x/music:free', architecture: { output_modalities: ['audio'] } },
    { id: 'y/paid-model', architecture: { output_modalities: ['text'] } },
    { id: 'z/safety:free', architecture: { output_modalities: ['text'] } },
    null,
  ];

  test('keeps free text models only, sorted, with context size', () => {
    expect(selectFreeModels(catalogue)).toEqual([
      { id: 'a/one:free', name: 'One', context: 32000 },
      { id: 'b/two:free', name: 'Two', context: 8000 },
    ]);
  });

  test('survives a bad catalogue', () => {
    expect(selectFreeModels(null)).toEqual([]);
    expect(selectFreeModels('nope')).toEqual([]);
  });
});

describe('modelChain', () => {
  test('puts the preferred model first, then the defaults, once each', () => {
    const chain = modelChain(DEFAULT_FREE_MODELS[2]);
    expect(chain[0]).toBe(DEFAULT_FREE_MODELS[2]);
    expect(new Set(chain).size).toBe(chain.length);
    expect(chain).toHaveLength(DEFAULT_FREE_MODELS.length);
  });

  test('ignores a preferred model that is not free', () => {
    expect(modelChain('anthropic/claude-sonnet-5')).toEqual(DEFAULT_FREE_MODELS);
  });

  test('with no preference it is just the defaults', () => {
    expect(modelChain(undefined)).toEqual(DEFAULT_FREE_MODELS);
  });
});

describe('classify', () => {
  test('maps HTTP statuses to what to do about them', () => {
    expect(classify(429, {})).toBe('rate-limit');
    expect(classify(401, {})).toBe('auth');
    expect(classify(402, {})).toBe('credits');
    expect(classify(404, {})).toBe('gone');
    expect(classify(503, {})).toBe('server');
    expect(classify(408, {})).toBe('timeout');
  });

  test('reads an error that arrives inside an HTTP 200 body', () => {
    expect(classify(200, { error: { code: 429 } })).toBe('rate-limit');
  });
});

describe('extractContent', () => {
  test('plain string content', () => {
    expect(extractContent(okBody('hello'))).toBe('hello');
  });

  test('content split into parts', () => {
    expect(extractContent({ choices: [{ message: { content: [{ text: 'a' }, { text: 'b' }] } }] })).toBe('ab');
  });

  test('missing or null content is empty, never a throw', () => {
    expect(extractContent({})).toBe('');
    expect(extractContent({ choices: [{ message: { content: null } }] })).toBe('');
    expect(extractContent(null)).toBe('');
  });
});

describe('chat', () => {
  test('refuses a non-free model before sending anything', async () => {
    const f = fakeFetch({});
    await expect(
      chat({ key: KEY, model: 'anthropic/claude-sonnet-5', prompt: 'x', fetchImpl: f }),
    ).rejects.toMatchObject({ kind: 'rejected' });
    expect(f.calls).toHaveLength(0);
  });

  test('refuses to run without a key', async () => {
    await expect(chat({ key: '', model: A, prompt: 'x', fetchImpl: fakeFetch({}) })).rejects.toMatchObject({
      kind: 'auth',
    });
  });

  test('returns the text and which model answered', async () => {
    const r = await chat({ key: KEY, model: A, prompt: 'x', fetchImpl: fakeFetch({ [A]: { status: 200, body: okBody('hi') } }) });
    expect(r).toEqual({ text: 'hi', model: A });
  });

  test('an empty reply is an error, not a success', async () => {
    await expect(
      chat({ key: KEY, model: A, prompt: 'x', fetchImpl: fakeFetch({ [A]: { status: 200, body: okBody('   ') } }) }),
    ).rejects.toMatchObject({ kind: 'empty' });
  });

  test('a timeout is reported as one', async () => {
    await expect(
      chat({ key: KEY, model: A, prompt: 'x', fetchImpl: fakeFetch({ [A]: 'abort' }) }),
    ).rejects.toMatchObject({ kind: 'timeout' });
  });

  test('never puts the key in an error message, even when the provider echoes it', async () => {
    const f = fakeFetch({
      [A]: { status: 500, body: { error: { message: `bad request for Bearer ${KEY}`, metadata: { raw: `key ${KEY} invalid` } } } },
    });
    const err = await chat({ key: KEY, model: A, prompt: 'x', fetchImpl: f }).catch((e) => e);
    expect(err.message).not.toContain(KEY);
    expect(JSON.stringify(err)).not.toContain(KEY);
  });
});

describe('chatWithFallback', () => {
  const run = (byModel, extra = {}) => {
    const f = fakeFetch(byModel);
    return {
      f,
      promise: chatWithFallback({ key: KEY, models: [A, B, C], prompt: 'x', fetchImpl: f, ...extra }),
    };
  };

  test('uses the first model when it works, and stops there', async () => {
    const { f, promise } = run({ [A]: { status: 200, body: okBody('from A') } });
    expect((await promise).model).toBe(A);
    expect(f.calls).toEqual([A]);
  });

  test('a rate-limited model falls through to the next', async () => {
    const { f, promise } = run({
      [A]: { status: 429, body: { error: { message: 'Provider returned error', code: 429 } } },
      [B]: { status: 200, body: okBody('from B') },
    });
    expect((await promise).model).toBe(B);
    expect(f.calls).toEqual([A, B]);
  });

  test('a timeout, an outage and a retired model all fall through', async () => {
    const { f, promise } = run({
      [A]: 'abort',
      [B]: { status: 503, body: {} },
      [C]: { status: 200, body: okBody('from C') },
    });
    expect((await promise).model).toBe(C);
    expect(f.calls).toEqual([A, B, C]);
  });

  test('a network failure falls through too', async () => {
    const { promise } = run({ [A]: 'network', [B]: { status: 200, body: okBody('ok') } });
    expect((await promise).model).toBe(B);
  });

  test('a reply the caller rejects counts as that model failing', async () => {
    const replies = { [A]: 'rambling prose', [B]: '[{"id":"1"}]' };
    const { f, promise } = run(
      { [A]: { status: 200, body: okBody(replies[A]) }, [B]: { status: 200, body: okBody(replies[B]) } },
      { accept: (text) => text.startsWith('[') },
    );
    expect((await promise).model).toBe(B);
    expect(f.calls).toEqual([A, B]);
  });

  test('a bad key stops at once — it would fail identically on every model', async () => {
    const { f, promise } = run({ [A]: { status: 401, body: { error: { message: 'No auth credentials', code: 401 } } } });
    await expect(promise).rejects.toMatchObject({ kind: 'auth' });
    expect(f.calls).toEqual([A]);
  });

  test('an out-of-credits account also stops at once', async () => {
    const { f, promise } = run({ [A]: { status: 402, body: {} } });
    await expect(promise).rejects.toMatchObject({ kind: 'credits' });
    expect(f.calls).toEqual([A]);
  });

  test('when every model fails, the error says why for each', async () => {
    const { promise } = run({
      [A]: { status: 429, body: { error: { message: 'busy', code: 429 } } },
      [B]: 'abort',
      [C]: { status: 503, body: {} },
    });
    const err = await promise.catch((e) => e);
    expect(err).toBeInstanceOf(OpenRouterError);
    expect(err.kind).toBe('exhausted');
    for (const id of [A, B, C]) expect(err.message).toContain(id);
    expect(err.message).toMatch(/rate-limit/);
    expect(err.message).toMatch(/timed out/);
  });

  test('reports each attempt so the worker can show progress', async () => {
    const seen = [];
    const { promise } = run(
      { [A]: { status: 429, body: {} }, [B]: { status: 200, body: okBody('ok') } },
      { onAttempt: (a) => seen.push([a.model, a.ok]) },
    );
    await promise;
    expect(seen).toEqual([[A, false], [B, true]]);
  });
});

describe('checkKey', () => {
  const res = (status, body) => async () => ({ ok: status >= 200 && status < 300, status, json: async () => body });

  test('reports a working key', async () => {
    const r = await checkKey(KEY, res(200, { data: { label: 'my key', is_free_tier: true, usage: 0 } }));
    expect(r).toEqual({ ok: true, label: 'my key', freeTier: true, usage: 0 });
  });

  test('reports a rejected key without echoing it', async () => {
    const r = await checkKey(KEY, res(401, {}));
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain(KEY);
  });

  test('handles no key and no network', async () => {
    expect((await checkKey('')).ok).toBe(false);
    expect((await checkKey(KEY, async () => { throw new Error('offline'); })).ok).toBe(false);
  });
});

describe('liveChain', () => {
  const { liveChain } = require('../lib/openrouter');

  test('drops models that are no longer free and keeps the order of the rest', () => {
    expect(liveChain(['a/x:free', 'b/y:free', 'c/z:free'], ['c/z:free', 'a/x:free'], 2)).toEqual([
      'a/x:free',
      'c/z:free',
    ]);
  });

  test('tops up from the live list so there is always something to try', () => {
    expect(liveChain(['gone/old:free'], ['new/one:free', 'new/two:free'], 6)).toEqual([
      'new/one:free',
      'new/two:free',
    ]);
  });

  test('never adds a model that is not tagged free', () => {
    expect(liveChain(['a/x:free'], ['a/x:free', 'paid/model', 'x/guard:free'], 6)).toEqual(['a/x:free']);
  });

  test('an unreachable live list leaves the chain alone', () => {
    const chain = ['a/x:free', 'b/y:free'];
    expect(liveChain(chain, [])).toBe(chain);
    expect(liveChain(chain, undefined)).toBe(chain);
  });
});
