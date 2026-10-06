const {
  validateKey,
  maskKey,
  sanitizeUpdate,
  publicView,
  resolveWorkerConfig,
  saveSettings,
  loadWorkerConfig,
} = require('../lib/settings');
const { DEFAULT_FREE_MODELS } = require('../lib/openrouter');

const KEY = 'sk-or-v1-0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

describe('validateKey', () => {
  test('accepts a real-shaped key and trims whitespace around it', () => {
    expect(validateKey(`  ${KEY}\n`)).toEqual({ ok: true, value: KEY });
  });

  test('rejects empty, wrong-prefix and spaced keys with a reason', () => {
    expect(validateKey('').ok).toBe(false);
    expect(validateKey('sk-ant-abcdefghijklmnopqrstuvwxyz').ok).toBe(false);
    expect(validateKey('sk-or-v1-abc def ghijklmnopqrstuvwxyz').ok).toBe(false);
    expect(validateKey('sk-or-short').ok).toBe(false);
    expect(validateKey(null).ok).toBe(false);
    expect(validateKey('').error).toBeTruthy();
  });
});

describe('maskKey', () => {
  test('shows a recognisable prefix and the last four characters only', () => {
    const masked = maskKey(KEY);
    expect(masked).toBe('sk-or-v1-…cdef');
    expect(masked).not.toContain(KEY.slice(10, -4));
  });

  test('shows nothing for a missing or tiny value', () => {
    expect(maskKey('')).toBe('');
    expect(maskKey(undefined)).toBe('');
    expect(maskKey('short')).toBe('');
  });
});

describe('sanitizeUpdate', () => {
  test('accepts a key, a free model and a driver', () => {
    const r = sanitizeUpdate({ openrouterKey: KEY, openrouterModel: 'google/gemma-4-31b-it:free', driver: 'openrouter' });
    expect(r.ok).toBe(true);
    expect(r.set).toEqual({ openrouterKey: KEY, openrouterModel: 'google/gemma-4-31b-it:free', driver: 'openrouter' });
  });

  test('only returns what was sent, so one field cannot blank another', () => {
    expect(sanitizeUpdate({ driver: 'cli' }).set).toEqual({ driver: 'cli' });
  });

  test('an empty key means "remove the saved key"', () => {
    const r = sanitizeUpdate({ openrouterKey: '' });
    expect(r.ok).toBe(true);
    expect(r.unset).toEqual(['openrouterKey']);
    expect(r.set).toEqual({});
  });

  test('rejects a paid model — free only is a rule, not a default', () => {
    const r = sanitizeUpdate({ openrouterModel: 'anthropic/claude-sonnet-5' });
    expect(r.ok).toBe(false);
    expect(r.errors.join()).toMatch(/free/i);
  });

  test('rejects an unknown driver and a malformed key', () => {
    expect(sanitizeUpdate({ driver: 'api' }).ok).toBe(false);
    expect(sanitizeUpdate({ openrouterKey: 'nope' }).ok).toBe(false);
  });

  test('rejects an empty or unrecognised update', () => {
    expect(sanitizeUpdate({}).ok).toBe(false);
    expect(sanitizeUpdate({ somethingElse: 1 }).ok).toBe(false);
    expect(sanitizeUpdate(null).ok).toBe(false);
  });

  test('ignores keys it does not know, so nothing sneaks into the document', () => {
    const r = sanitizeUpdate({ driver: 'cli', _id: 'x', $set: { evil: 1 } });
    expect(r.set).toEqual({ driver: 'cli' });
  });
});

describe('publicView — the only shape the API returns', () => {
  const doc = { openrouterKey: KEY, driver: 'openrouter', openrouterModel: 'google/gemma-4-31b-it:free' };

  test('never contains the key, anywhere', () => {
    expect(JSON.stringify(publicView(doc, {}))).not.toContain(KEY);
    expect(JSON.stringify(publicView(doc, {}))).not.toContain(KEY.slice(12, -4));
  });

  test('says whether a key exists, shows the mask, and where it came from', () => {
    expect(publicView(doc, {})).toMatchObject({ hasKey: true, keyHint: 'sk-or-v1-…cdef', keySource: 'settings' });
  });

  test('falls back to the environment key, and says so', () => {
    const v = publicView({}, { OPENROUTER_API_KEY: KEY });
    expect(v).toMatchObject({ hasKey: true, keySource: 'env' });
    expect(JSON.stringify(v)).not.toContain(KEY);
  });

  test('reports no key plainly', () => {
    expect(publicView({}, {})).toMatchObject({ hasKey: false, keyHint: '', keySource: null, driver: 'cli' });
  });
});

describe('resolveWorkerConfig', () => {
  test('settings win over environment variables', () => {
    const cfg = resolveWorkerConfig(
      { openrouterKey: KEY, driver: 'openrouter' },
      { OPENROUTER_API_KEY: 'sk-or-v1-from-env', CATEGORIZE_DRIVER: 'cli' },
    );
    expect(cfg.driver).toBe('openrouter');
    expect(cfg.openrouter.key).toBe(KEY);
  });

  test('the environment is the fallback when nothing is saved', () => {
    const cfg = resolveWorkerConfig({}, { OPENROUTER_API_KEY: KEY, CATEGORIZE_DRIVER: 'openrouter' });
    expect(cfg.driver).toBe('openrouter');
    expect(cfg.openrouter.key).toBe(KEY);
  });

  test('defaults to the CLI, as before, when nothing is configured', () => {
    expect(resolveWorkerConfig({}, {}).driver).toBe('cli');
  });

  test('the model chain starts with the preferred model, then the defaults', () => {
    const cfg = resolveWorkerConfig({ openrouterModel: DEFAULT_FREE_MODELS[3] }, {});
    expect(cfg.openrouter.models[0]).toBe(DEFAULT_FREE_MODELS[3]);
    expect(cfg.openrouter.models).toHaveLength(DEFAULT_FREE_MODELS.length);
  });

  test('a saved non-free model is ignored rather than trusted', () => {
    const cfg = resolveWorkerConfig({ openrouterModel: 'anthropic/claude-sonnet-5' }, {});
    expect(cfg.openrouter.models).toEqual(DEFAULT_FREE_MODELS);
  });
});

describe('saveSettings and loadWorkerConfig against a fake collection', () => {
  function fakeCol() {
    const store = {};
    return {
      store,
      findOne: async () => (store.main ? { ...store.main } : null),
      updateOne: async (_q, update) => {
        store.main = { ...(store.main || {}), _id: 'main', ...(update.$set || {}) };
        for (const k of Object.keys(update.$unset || {})) delete store.main[k];
      },
    };
  }

  test('saves, then the worker picks the new key up', async () => {
    const col = fakeCol();
    const saved = await saveSettings(col, { openrouterKey: KEY, driver: 'openrouter' });
    expect(saved.error).toBeUndefined();

    const cfg = await loadWorkerConfig(col, {});
    expect(cfg).toMatchObject({ driver: 'openrouter', openrouter: { key: KEY } });
  });

  test('changing the key replaces it; removing it clears it', async () => {
    const col = fakeCol();
    await saveSettings(col, { openrouterKey: KEY });
    const next = `${KEY.slice(0, -4)}ffff`;
    await saveSettings(col, { openrouterKey: next });
    expect((await loadWorkerConfig(col, {})).openrouter.key).toBe(next);

    await saveSettings(col, { openrouterKey: '' });
    expect((await loadWorkerConfig(col, {})).openrouter.key).toBe('');
  });

  test('an invalid update changes nothing and says why', async () => {
    const col = fakeCol();
    await saveSettings(col, { openrouterKey: KEY });
    const r = await saveSettings(col, { openrouterModel: 'anthropic/claude-sonnet-5' });
    expect(r.error).toMatch(/free/i);
    expect(col.store.main.openrouterModel).toBeUndefined();
  });

  test('unreadable settings fall back to the environment instead of stopping the worker', async () => {
    const broken = { findOne: async () => { throw new Error('db down'); } };
    const cfg = await loadWorkerConfig(broken, { OPENROUTER_API_KEY: KEY });
    expect(cfg.openrouter.key).toBe(KEY);
  });
});
