'use client';

import { useRef, useState } from 'react';
import { parseReceipt, DOC_CATEGORIES } from '@/lib/receipt';
import { preparePhoto, readText } from '@/lib/ocr-client';

const DOC_TYPES = [
  ['receipt', 'Receipt'],
  ['invoice', 'Invoice'],
  ['bill', 'Bill'],
  ['other', 'Other'],
];
const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD'];

// A photo that yields less than this is almost certainly unreadable.
const MIN_READABLE_CHARS = 20;

function describe(m) {
  switch (m.status) {
    case 'loading tesseract core':
      return 'Loading the reader…';
    case 'loading language traineddata':
      return 'Downloading language data — first scan only…';
    case 'initializing tesseract':
    case 'initializing api':
    case 'loaded language traineddata':
      return 'Starting…';
    case 'recognizing text':
      return `Reading the text… ${Math.round((m.progress || 0) * 100)}%`;
    default:
      return null;
  }
}

function toForm(parsed) {
  return {
    docType: parsed.docType,
    vendor: parsed.vendor || '',
    docDate: parsed.docDate || '',
    dueDate: parsed.dueDate || '',
    amount: parsed.amount == null ? '' : String(parsed.amount),
    currency: parsed.currency,
    invoiceNo: parsed.invoiceNo || '',
    category: parsed.category,
    tax: parsed.tax == null ? '' : String(parsed.tax),
    gstin: parsed.gstin || '',
    note: '',
  };
}

/** A field the parser found from a label is solid; anything else deserves a look. */
function Flag({ sources, field, value }) {
  const s = sources[field];
  if (s === 'label' || s === 'terms') return null;
  if (value === '' || value == null) return <span className="flag miss">missing</span>;
  return <span className="flag check">check</span>;
}

export default function ScanPanel({ onOpenDocs, onSaved }) {
  const [phase, setPhase] = useState('idle'); // idle | working | review | saving | saved
  const [progress, setProgress] = useState({ label: '', pct: null });
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [photo, setPhoto] = useState('');
  const [rawText, setRawText] = useState('');
  const [form, setForm] = useState(null);
  const [sources, setSources] = useState({});
  const [pasted, setPasted] = useState('');
  const [showText, setShowText] = useState(false);
  const [savedDoc, setSavedDoc] = useState(null);

  const cameraRef = useRef(null);
  const libraryRef = useRef(null);

  function reset() {
    setPhase('idle');
    setError('');
    setNotice('');
    setPhoto('');
    setRawText('');
    setForm(null);
    setSources({});
    setPasted('');
    setShowText(false);
    setSavedDoc(null);
    setProgress({ label: '', pct: null });
  }

  function review(text, photoUrl) {
    const parsed = parseReceipt(text);
    setRawText(text);
    setPhoto(photoUrl);
    setForm(toForm(parsed));
    setSources(parsed.sources);
    setNotice(
      text.replace(/\s/g, '').length < MIN_READABLE_CHARS
        ? "That photo didn't read well. Try better light and hold steady — or fill the fields in yourself below."
        : '',
    );
    setPhase('review');
  }

  async function handleFile(event) {
    const file = event.target.files && event.target.files[0];
    event.target.value = ''; // so choosing the same photo again still fires
    if (!file) return;

    setError('');
    setPhase('working');
    setProgress({ label: 'Preparing the photo…', pct: null });

    try {
      const { canvas, stored } = await preparePhoto(file);

      setProgress({ label: 'Loading the reader…', pct: null });
      const text = await readText(canvas, (m) => {
        const label = describe(m);
        if (label) setProgress({ label, pct: m.status === 'recognizing text' ? m.progress : null });
      });

      review(text, stored);
    } catch (err) {
      setError(err.message || 'Something went wrong reading that photo.');
      setPhase('idle');
    }
  }

  function handlePaste() {
    if (!pasted.trim()) return;
    review(pasted, '');
  }

  function reparse() {
    const parsed = parseReceipt(rawText);
    setForm((prev) => ({ ...toForm(parsed), note: prev.note }));
    setSources(parsed.sources);
  }

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  async function save(event) {
    event.preventDefault();
    if (!form.vendor.trim()) {
      setError('Add a vendor name — even just the shop name.');
      return;
    }

    setError('');
    setPhase('saving');

    try {
      const res = await fetch('/api/docs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, rawText, image: photo }),
      });
      const data = await res.json();

      if (!res.ok) {
        setError(data.error || 'Could not save.');
        setPhase('review');
        return;
      }

      setSavedDoc(data.doc);
      setPhase('saved');
      onSaved?.();
    } catch {
      setError('Could not reach the server — your scan is still here, try again.');
      setPhase('review');
    }
  }

  return (
    <div className="scan">
      {error && <div className="bank-error">{error}</div>}

      {phase === 'idle' && (
        <>
          <div className="scan-hero">
            <label className="scan-btn primary">
              <input
                ref={cameraRef}
                className="visually-hidden"
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handleFile}
              />
              <span className="scan-btn-title">Scan with camera</span>
              <span className="scan-btn-sub">Receipt, invoice or bill</span>
            </label>

            <label className="scan-btn">
              <input
                ref={libraryRef}
                className="visually-hidden"
                type="file"
                accept="image/*"
                onChange={handleFile}
              />
              <span className="scan-btn-title">Choose a photo</span>
              <span className="scan-btn-sub">From your gallery</span>
            </label>
          </div>

          <p className="scan-note">
            The text is read on your phone — nothing is uploaded until you press Save. The first scan
            downloads the reader (about 6–7&nbsp;MB), then it&apos;s remembered.
          </p>

          <details className="scan-paste">
            <summary>Or paste text instead</summary>
            <p className="scan-note">
              On iPhone, open a photo, press and hold on the text, and choose Copy — Apple&apos;s own text
              reading is often better than ours.
            </p>
            <textarea
              value={pasted}
              onChange={(e) => setPasted(e.target.value)}
              placeholder="Paste the text of a receipt or invoice…"
              rows={6}
            />
            <button className="btn" onClick={handlePaste} disabled={!pasted.trim()}>
              Read this text
            </button>
          </details>
        </>
      )}

      {phase === 'working' && (
        <div className="scan-working">
          <div className="scan-spinner" aria-hidden="true" />
          <div className="scan-progress-label">{progress.label}</div>
          <div className="scan-bar" aria-hidden="true">
            <span
              className={progress.pct == null ? 'indeterminate' : ''}
              style={progress.pct == null ? undefined : { width: `${Math.round(progress.pct * 100)}%` }}
            />
          </div>
        </div>
      )}

      {(phase === 'review' || phase === 'saving') && form && (
        <form className="scan-review" onSubmit={save}>
          {notice && <div className="scan-warn">{notice}</div>}

          <div className="scan-review-grid">
            {photo && (
              // eslint-disable-next-line @next/next/no-img-element
              <img className="scan-photo" src={photo} alt="The document you scanned" />
            )}

            <div className="scan-fields">
              <p className="scan-note flush">
                Check these against the photo. Fields marked <span className="flag check">check</span> or{' '}
                <span className="flag miss">missing</span> weren&apos;t read with confidence.
              </p>

              <div className="field-row">
                <label>
                  Type
                  <select value={form.docType} onChange={set('docType')}>
                    {DOC_TYPES.map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Category <Flag sources={sources} field="category" value={form.category} />
                  <select value={form.category} onChange={set('category')}>
                    {DOC_CATEGORIES.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </label>
              </div>

              <label>
                Vendor <Flag sources={sources} field="vendor" value={form.vendor} />
                <input value={form.vendor} onChange={set('vendor')} maxLength={120} required />
              </label>

              <div className="field-row">
                <label>
                  Amount <Flag sources={sources} field="amount" value={form.amount} />
                  <input
                    value={form.amount}
                    onChange={set('amount')}
                    inputMode="decimal"
                    placeholder="0.00"
                  />
                </label>
                <label>
                  Currency <Flag sources={sources} field="currency" value={form.currency} />
                  <select value={form.currency} onChange={set('currency')}>
                    {CURRENCIES.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="field-row">
                <label>
                  Date <Flag sources={sources} field="docDate" value={form.docDate} />
                  <input type="date" value={form.docDate} onChange={set('docDate')} />
                </label>
                <label>
                  Due date
                  <input type="date" value={form.dueDate} onChange={set('dueDate')} />
                </label>
              </div>

              <label>
                Invoice / bill no.
                <input value={form.invoiceNo} onChange={set('invoiceNo')} maxLength={60} />
              </label>

              <div className="field-row">
                <label>
                  Tax
                  <input value={form.tax} onChange={set('tax')} inputMode="decimal" placeholder="optional" />
                </label>
                <label>
                  GSTIN
                  <input value={form.gstin} onChange={set('gstin')} maxLength={20} placeholder="optional" />
                </label>
              </div>

              <label>
                Note
                <textarea value={form.note} onChange={set('note')} rows={2} maxLength={2000} />
              </label>
            </div>
          </div>

          <details className="scan-raw" open={showText} onToggle={(e) => setShowText(e.target.open)}>
            <summary>Text I read from the photo</summary>
            <textarea value={rawText} onChange={(e) => setRawText(e.target.value)} rows={8} />
            <button type="button" className="btn-ghost" onClick={reparse}>
              Re-read the fields from this text
            </button>
          </details>

          <div className="scan-actions">
            <button type="button" className="btn-ghost" onClick={reset} disabled={phase === 'saving'}>
              Discard
            </button>
            <button className="btn" type="submit" disabled={phase === 'saving'}>
              {phase === 'saving' ? 'Saving…' : 'Save to Docs'}
            </button>
          </div>
        </form>
      )}

      {phase === 'saved' && savedDoc && (
        <div className="scan-done">
          <div className="scan-done-mark" aria-hidden="true">
            ✓
          </div>
          <h3>Saved</h3>
          <p>
            {savedDoc.vendor}
            {typeof savedDoc.amount === 'number' && ` · ${savedDoc.currency} ${savedDoc.amount.toFixed(2)}`}
            {savedDoc.dueDate && ` · due ${savedDoc.dueDate}`}
          </p>
          <div className="scan-actions center">
            <button className="btn-ghost" onClick={onOpenDocs}>
              View in Docs
            </button>
            <button className="btn" onClick={reset}>
              Scan another
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
