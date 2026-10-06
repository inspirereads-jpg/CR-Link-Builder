// App settings: which categorizer to use and the OpenRouter key and model.
//
// Stored in one document in MongoDB so it can be changed from the Settings
// screen on any device, and read by the worker on your PC. The worker is the
// only thing that uses the key — the website never does.
//
// The key is a secret, so the rule is: it goes in, and it never comes out.
// publicView() is the only shape the API returns and it carries a masked hint,
// never the key itself.

const { isFreeModelId, modelChain, DEFAULT_FREE_MODELS } = require('./openrouter');

const SETTINGS_ID = 'main';
const DRIVERS = ['cli', 'openrouter'];

/** OpenRouter keys look like sk-or-v1-<64 hex>; accept the shape, not the exact length. */
function validateKey(raw) {
  const key = typeof raw === 'string' ? raw.trim() : '';
  if (!key) return { ok: false, error: 'Paste your OpenRouter key.' };
  if (/\s/.test(key)) return { ok: false, error: 'A key has no spaces or line breaks — check what you pasted.' };
  if (!/^sk-or-[A-Za-z0-9_-]{16,200}$/.test(key)) {
    return { ok: false, error: 'That does not look like an OpenRouter key (they start with sk-or-).' };
  }
  return { ok: true, value: key };
}

/** "sk-or-v1-…bb176" — enough to recognise a key, not enough to use it. */
function maskKey(key) {
  if (typeof key !== 'string' || key.length < 12) return '';
  return `${key.slice(0, 9)}…${key.slice(-4)}`;
}

/**
 * Validate an update from the Settings form. Only the keys present are
 * returned, so saving one field cannot blank another. `openrouterKey: ''`
 * means "remove the saved key".
 */
function sanitizeUpdate(input) {
  const src = input && typeof input === 'object' ? input : {};
  const has = (k) => Object.prototype.hasOwnProperty.call(src, k);
  const set = {};
  const unset = [];
  const errors = [];

  if (has('openrouterKey')) {
    if (src.openrouterKey === '' || src.openrouterKey === null) {
      unset.push('openrouterKey');
    } else {
      const k = validateKey(src.openrouterKey);
      if (k.ok) set.openrouterKey = k.value;
      else errors.push(k.error);
    }
  }

  if (has('openrouterModel')) {
    if (src.openrouterModel === '' || src.openrouterModel === null) {
      unset.push('openrouterModel');
    } else if (isFreeModelId(src.openrouterModel)) {
      set.openrouterModel = src.openrouterModel;
    } else {
      errors.push('Only free models (ending in :free) can be chosen.');
    }
  }

  if (has('driver')) {
    if (DRIVERS.includes(src.driver)) set.driver = src.driver;
    else errors.push('Choose OpenRouter or the Claude CLI.');
  }

  if (!errors.length && !Object.keys(set).length && !unset.length) errors.push('Nothing to save.');

  return { ok: errors.length === 0, set, unset, errors };
}

/** What the API may return. Never includes the key. */
function publicView(doc, env = process.env) {
  const stored = (doc && doc.openrouterKey) || '';
  const fromEnv = env.OPENROUTER_API_KEY || '';
  const active = stored || fromEnv;

  return {
    driver: (doc && doc.driver) || env.CATEGORIZE_DRIVER || 'cli',
    openrouterModel: (doc && doc.openrouterModel) || '',
    defaultModels: DEFAULT_FREE_MODELS,
    hasKey: Boolean(active),
    keyHint: maskKey(active),
    keySource: stored ? 'settings' : fromEnv ? 'env' : null,
    updatedAt: (doc && doc.updatedAt) || null,
  };
}

/**
 * What the worker should use. Settings win over environment variables, so a
 * key changed on the Settings screen takes effect without editing a file; the
 * environment is only the fallback.
 */
function resolveWorkerConfig(doc, env = process.env) {
  const key = (doc && doc.openrouterKey) || env.OPENROUTER_API_KEY || '';
  const driver = (doc && doc.driver) || env.CATEGORIZE_DRIVER || 'cli';

  return {
    driver,
    openrouter: {
      key,
      models: modelChain(doc && doc.openrouterModel),
    },
  };
}

async function getSettingsDoc(col) {
  return (await col.findOne({ _id: SETTINGS_ID })) || {};
}

async function saveSettings(col, input) {
  const clean = sanitizeUpdate(input);
  if (!clean.ok) return { error: clean.errors.join(' ') };

  const update = { $set: { ...clean.set, updatedAt: new Date() } };
  if (clean.unset.length) update.$unset = Object.fromEntries(clean.unset.map((k) => [k, '']));

  await col.updateOne({ _id: SETTINGS_ID }, update, { upsert: true });
  return { doc: await getSettingsDoc(col) };
}

/** For the worker: read settings from the database and resolve them. */
async function loadWorkerConfig(col, env = process.env) {
  let doc = {};
  try {
    doc = await getSettingsDoc(col);
  } catch {
    // Settings unreadable: fall back to the environment rather than stopping.
  }
  return resolveWorkerConfig(doc, env);
}

module.exports = {
  SETTINGS_ID,
  DRIVERS,
  validateKey,
  maskKey,
  sanitizeUpdate,
  publicView,
  resolveWorkerConfig,
  getSettingsDoc,
  saveSettings,
  loadWorkerConfig,
};
