'use client';

import { useCallback, useEffect, useState } from 'react';
import ThemePicker from '@/components/ThemePicker';

const DRIVERS = [
  ['openrouter', 'OpenRouter — free models'],
  ['cli', 'Claude CLI — needs a sign-in on your PC'],
];

export default function SettingsPanel() {
  const [settings, setSettings] = useState(null);
  const [models, setModels] = useState([]);
  const [modelsLive, setModelsLive] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [newKey, setNewKey] = useState('');
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState(null); // { tone: 'ok' | 'bad', text }

  const load = useCallback(async () => {
    try {
      const [s, m] = await Promise.all([fetch('/api/settings'), fetch('/api/settings/models')]);
      const sd = await s.json();
      const md = await m.json();

      if (!s.ok) {
        setLoadError(sd.error || 'Could not load settings.');
        return;
      }
      setSettings(sd.settings);
      setModels(md.models || []);
      setModelsLive(md.live !== false);
      setLoadError('');
    } catch {
      setLoadError('Could not reach the server.');
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function save(update, doing) {
    setBusy(doing);
    setMessage(null);

    try {
      const res = await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(update),
      });
      const data = await res.json();

      if (!res.ok) {
        setMessage({ tone: 'bad', text: data.error || 'Could not save.' });
        return false;
      }
      setSettings(data.settings);
      return true;
    } catch {
      setMessage({ tone: 'bad', text: 'Could not reach the server.' });
      return false;
    } finally {
      setBusy('');
    }
  }

  async function testKey(candidate) {
    setBusy('test');
    setMessage(null);

    try {
      const res = await fetch('/api/settings/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(candidate ? { openrouterKey: candidate } : {}),
      });
      const data = await res.json();

      setMessage(
        data.ok
          ? {
              tone: 'ok',
              text: `Key works${data.freeTier ? ' — free tier account' : ''}.`,
            }
          : { tone: 'bad', text: data.reason || 'That key did not work.' },
      );
    } catch {
      setMessage({ tone: 'bad', text: 'Could not reach the server.' });
    } finally {
      setBusy('');
    }
  }

  async function saveKey(event) {
    event.preventDefault();
    if (!newKey.trim()) return;

    if (await save({ openrouterKey: newKey }, 'key')) {
      setNewKey('');
      setMessage({ tone: 'ok', text: 'Key saved. The worker uses it on its next run.' });
    }
  }

  async function removeKey() {
    if (!window.confirm('Remove the saved OpenRouter key? Categorizing through OpenRouter will stop until you add one.')) {
      return;
    }
    if (await save({ openrouterKey: '' }, 'key')) {
      setMessage({ tone: 'ok', text: 'Key removed.' });
    }
  }

  if (loadError) return <div className="bank-error">{loadError}</div>;
  if (!settings) return <div className="empty-state">Loading…</div>;

  const modelKnown = !settings.openrouterModel || models.some((m) => m.id === settings.openrouterModel);

  return (
    <div className="settings">
      {message && <div className={`settings-msg ${message.tone}`}>{message.text}</div>}

      <ThemePicker />

      <section className="settings-card">
        <h3>How links get categorized</h3>
        <p className="settings-help">
          This runs on your PC when you start the worker (<code>node worker.js</code>), not on the website.
        </p>

        <label className="settings-field">
          Categorizer
          <select
            value={settings.driver}
            disabled={busy === 'driver'}
            onChange={(e) => save({ driver: e.target.value }, 'driver')}
          >
            {DRIVERS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
      </section>

      <section className="settings-card">
        <h3>OpenRouter key</h3>

        <div className="key-status">
          {settings.hasKey ? (
            <>
              <span className="key-dot on" aria-hidden="true" />
              <span>
                Saved: <code>{settings.keyHint}</code>
                {settings.keySource === 'env' && <span className="settings-help"> (from the .env.local file)</span>}
              </span>
            </>
          ) : (
            <>
              <span className="key-dot" aria-hidden="true" />
              <span>No key saved</span>
            </>
          )}
        </div>

        <div className="settings-row">
          <button className="btn-ghost" onClick={() => testKey('')} disabled={!settings.hasKey || busy === 'test'}>
            {busy === 'test' ? 'Checking…' : 'Test this key'}
          </button>
          {settings.hasKey && settings.keySource === 'settings' && (
            <button className="btn-ghost danger" onClick={removeKey} disabled={busy === 'key'}>
              Remove key
            </button>
          )}
        </div>

        <form className="settings-form" onSubmit={saveKey}>
          <label className="settings-field">
            {settings.hasKey ? 'Replace with a new key' : 'Add your key'}
            <input
              type="password"
              value={newKey}
              onChange={(e) => setNewKey(e.target.value)}
              placeholder="sk-or-v1-…"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
            />
          </label>
          <div className="settings-row">
            <button
              type="button"
              className="btn-ghost"
              onClick={() => testKey(newKey)}
              disabled={!newKey.trim() || busy === 'test'}
            >
              Check before saving
            </button>
            <button className="btn" type="submit" disabled={!newKey.trim() || busy === 'key'}>
              {busy === 'key' ? 'Saving…' : 'Save key'}
            </button>
          </div>
        </form>

        <p className="settings-help">
          Create or revoke keys at openrouter.ai/keys. Once saved, the key is never shown again — only its last four
          characters.
        </p>
      </section>

      <section className="settings-card">
        <h3>Free model</h3>
        <p className="settings-help">
          Only free models can be chosen. They are often busy or slow, so if your pick doesn&apos;t answer, the worker
          tries the others in turn before giving up.
        </p>

        <label className="settings-field">
          Try this one first
          <select
            value={settings.openrouterModel}
            disabled={busy === 'model'}
            onChange={(e) => save({ openrouterModel: e.target.value }, 'model')}
          >
            <option value="">Automatic (recommended)</option>
            {!modelKnown && <option value={settings.openrouterModel}>{settings.openrouterModel} (no longer listed)</option>}
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.id}
                {m.context ? ` · ${Math.round(m.context / 1000)}k` : ''}
              </option>
            ))}
          </select>
        </label>

        {!modelsLive && (
          <p className="settings-help">Couldn&apos;t reach OpenRouter just now, so this is the built-in list.</p>
        )}
        {!modelKnown && (
          <p className="settings-help">
            That model has been removed from the free list. It will fail and the next one will be used — pick another
            above.
          </p>
        )}
      </section>

      <section className="settings-card muted">
        <h3>Good to know</h3>
        <ul className="settings-list">
          <li>
            Free accounts have a daily request limit (around 50 a day when no credits have been bought — check
            OpenRouter for the current figure). The worker sends five links per request, so that is a few hundred links
            a day.
          </li>
          <li>Free models may log what they are sent. Only link titles and page text go to them — never your scanned documents.</li>
        </ul>
      </section>
    </div>
  );
}
