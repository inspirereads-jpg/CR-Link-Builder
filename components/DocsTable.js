'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { DOC_CATEGORIES } from '@/lib/receipt';
import { SearchIcon } from '@/components/Icons';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD'];
const STATUSES = [
  ['', 'All'],
  ['review', 'Needs review'],
  ['unpaid', 'Unpaid'],
  ['due-soon', 'Due soon'],
  ['overdue', 'Overdue'],
  ['paid', 'Paid'],
];

/** The user's own "today" — the server is in UTC and would call it tomorrow. */
function localToday() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function daysBetween(fromIso, toIso) {
  const [fy, fm, fd] = fromIso.split('-').map(Number);
  const [ty, tm, td] = toIso.split('-').map(Number);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86400000);
}

function formatDate(iso) {
  if (!iso) return '—';
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

function money(amount, currency) {
  if (typeof amount !== 'number') return '—';
  try {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: currency || 'INR' }).format(amount);
  } catch {
    return `${currency || ''} ${amount.toFixed(2)}`;
  }
}

function moneyMap(map) {
  const entries = Object.entries(map || {});
  return entries.length ? entries.map(([c, v]) => money(v, c)).join(' + ') : '—';
}

/** Last twelve months, newest first, for the month filter. */
function monthOptions(today) {
  const [y, m] = today.split('-').map(Number);
  const out = [];
  for (let i = 0; i < 12; i++) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    const value = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    out.push([value, `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`]);
  }
  return out;
}

function statusOf(doc, today) {
  if (doc.paid) return { label: 'Paid', tone: 'paid' };
  if (!doc.dueDate) return { label: '—', tone: 'none' };

  const days = daysBetween(today, doc.dueDate);
  if (days < 0) return { label: `Overdue ${-days}d`, tone: 'overdue' };
  if (days === 0) return { label: 'Due today', tone: 'soon' };
  if (days <= 7) return { label: `Due in ${days}d`, tone: 'soon' };
  return { label: `Due in ${days}d`, tone: 'later' };
}

function DocEditor({ doc, onSaved, onCancel }) {
  const [form, setForm] = useState({
    vendor: doc.vendor || '',
    docType: doc.docType || 'other',
    category: doc.category || 'Other',
    amount: typeof doc.amount === 'number' ? String(doc.amount) : '',
    currency: doc.currency || 'INR',
    docDate: doc.docDate || '',
    dueDate: doc.dueDate || '',
    invoiceNo: doc.invoiceNo || '',
    tax: typeof doc.tax === 'number' ? String(doc.tax) : '',
    gstin: doc.gstin || '',
    note: doc.note || '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [rawText, setRawText] = useState(null);

  useEffect(() => {
    let live = true;
    fetch(`/api/docs/${doc._id}`)
      .then((r) => r.json())
      .then((d) => live && setRawText(d.doc ? d.doc.rawText || '' : ''))
      .catch(() => live && setRawText(''));
    return () => {
      live = false;
    };
  }, [doc._id]);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    setError('');

    try {
      const res = await fetch(`/api/docs/${doc._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        // Opening a scanned document and saving it is the review: whatever you
        // left in the form is now what you accepted.
        body: JSON.stringify({ ...form, needsReview: false }),
      });
      const data = await res.json();
      if (!res.ok) setError(data.error || 'Could not save.');
      else onSaved(data.doc);
    } catch {
      setError('Could not reach the server.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="doc-editor" onSubmit={submit}>
      <div className="doc-editor-grid">
        {doc.hasImage && (
          <a href={`/api/docs/${doc._id}/image`} target="_blank" rel="noreferrer" className="doc-photo">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/docs/${doc._id}/image`} alt={`Scan of ${doc.vendor}`} loading="lazy" />
          </a>
        )}

        <div className="scan-fields">
          {error && <div className="bank-error">{error}</div>}

          <label>
            Vendor
            <input value={form.vendor} onChange={set('vendor')} maxLength={120} required />
          </label>

          <div className="field-row">
            <label>
              Amount
              <input value={form.amount} onChange={set('amount')} inputMode="decimal" />
            </label>
            <label>
              Currency
              <select value={form.currency} onChange={set('currency')}>
                {CURRENCIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
          </div>

          <div className="field-row">
            <label>
              Date
              <input type="date" value={form.docDate} onChange={set('docDate')} />
            </label>
            <label>
              Due date
              <input type="date" value={form.dueDate} onChange={set('dueDate')} />
            </label>
          </div>

          <div className="field-row">
            <label>
              Type
              <select value={form.docType} onChange={set('docType')}>
                {['receipt', 'invoice', 'bill', 'other'].map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </label>
            <label>
              Category
              <select value={form.category} onChange={set('category')}>
                {DOC_CATEGORIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
          </div>

          <div className="field-row">
            <label>
              Invoice / bill no.
              <input value={form.invoiceNo} onChange={set('invoiceNo')} maxLength={60} />
            </label>
            <label>
              Tax
              <input value={form.tax} onChange={set('tax')} inputMode="decimal" />
            </label>
          </div>

          <label>
            GSTIN
            <input value={form.gstin} onChange={set('gstin')} maxLength={20} />
          </label>

          <label>
            Note
            <textarea value={form.note} onChange={set('note')} rows={2} maxLength={2000} />
          </label>
        </div>
      </div>

      {rawText && (
        <details className="scan-raw">
          <summary>Scanned text</summary>
          <pre className="doc-raw">{rawText}</pre>
        </details>
      )}

      <div className="scan-actions">
        <button type="button" className="btn-ghost" onClick={onCancel}>
          Cancel
        </button>
        <button className="btn" type="submit" disabled={saving}>
          {saving ? 'Saving…' : 'Save changes'}
        </button>
      </div>
    </form>
  );
}

export default function DocsTable({ refreshKey, onScan }) {
  const today = useMemo(localToday, []);
  const months = useMemo(() => monthOptions(today), [today]);

  const [docs, setDocs] = useState([]);
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [month, setMonth] = useState('');
  const [status, setStatus] = useState('');
  const [openId, setOpenId] = useState(null);

  const query = useMemo(() => {
    const p = new URLSearchParams({ today });
    if (q.trim()) p.set('q', q.trim());
    if (category) p.set('category', category);
    if (month) p.set('month', month);
    if (status) p.set('status', status);
    return p.toString();
  }, [today, q, category, month, status]);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/docs?${query}`);
      const data = await res.json();
      if (res.ok) {
        setDocs(data.docs);
        setStats(data.stats);
        setError('');
      } else {
        setError(data.error || 'Could not load your documents.');
      }
    } catch {
      setError('Could not reach the server.');
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => {
    const timer = setTimeout(load, q ? 300 : 0);
    return () => clearTimeout(timer);
  }, [load, q, refreshKey]);

  async function togglePaid(doc) {
    const paid = !doc.paid;

    // Show it immediately — the round trip takes about a second, and a tap
    // that visibly does nothing for a second reads as broken on a phone.
    setDocs((prev) => prev.map((d) => (d._id === doc._id ? { ...d, paid } : d)));

    try {
      const res = await fetch(`/api/docs/${doc._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paid }),
      });
      if (!res.ok) setError('Could not update that document.');
    } catch {
      setError('Could not reach the server.');
    }

    // Reload either way: on success it refreshes the header totals, on failure
    // it puts the row back to what the server actually has.
    load();
  }

  async function approve(doc) {
    // Same optimistic update as marking paid: the badge goes at once. Inside
    // the "needs review" filter the row itself has to go, or an approved
    // document sits in the list of things still awaiting approval.
    setDocs((prev) =>
      status === 'review'
        ? prev.filter((d) => d._id !== doc._id)
        : prev.map((d) => (d._id === doc._id ? { ...d, needsReview: false } : d)),
    );

    try {
      const res = await fetch(`/api/docs/${doc._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ needsReview: false }),
      });
      if (!res.ok) setError('Could not update that document.');
    } catch {
      setError('Could not reach the server.');
    }
    load();
  }

  async function remove(doc) {
    if (!window.confirm(`Delete ${doc.vendor}${doc.amount ? ` (${money(doc.amount, doc.currency)})` : ''}? This can't be undone.`)) {
      return;
    }
    const res = await fetch(`/api/docs/${doc._id}`, { method: 'DELETE' });
    if (res.ok) {
      setOpenId(null);
      load();
    }
  }

  // Totals for exactly the rows on screen, one line per currency.
  const shown = useMemo(() => {
    const sums = {};
    for (const d of docs) {
      if (typeof d.amount === 'number') sums[d.currency] = Math.round(((sums[d.currency] || 0) + d.amount) * 100) / 100;
    }
    return sums;
  }, [docs]);

  const filtered = Boolean(q || category || month || status);

  return (
    <div className="docs">
      {stats && (
        <div className="doc-stats">
          {/* Only appears when something is waiting — a zero would just be
              clutter. Tapping it filters to exactly those documents. */}
          {stats.needsReview > 0 && (
            <button
              className="doc-stat clickable review"
              onClick={() => setStatus(status === 'review' ? '' : 'review')}
            >
              <span className="stat-label">To review</span>
              <span className="doc-stat-value">{stats.needsReview}</span>
            </button>
          )}
          <div className="doc-stat">
            <span className="stat-label">Spent this month</span>
            <span className="doc-stat-value">{moneyMap(stats.spentThisMonth)}</span>
          </div>
          <div className="doc-stat">
            <span className="stat-label">Unpaid</span>
            <span className="doc-stat-value">{moneyMap(stats.unpaid)}</span>
          </div>
          <button
            className={`doc-stat clickable${stats.dueSoon ? ' warn' : ''}`}
            onClick={() => setStatus(status === 'due-soon' ? '' : 'due-soon')}
          >
            <span className="stat-label">Due in 7 days</span>
            <span className="doc-stat-value">{stats.dueSoon}</span>
          </button>
          <button
            className={`doc-stat clickable${stats.overdue ? ' bad' : ''}`}
            onClick={() => setStatus(status === 'overdue' ? '' : 'overdue')}
          >
            <span className="stat-label">Overdue</span>
            <span className="doc-stat-value">{stats.overdue}</span>
          </button>
        </div>
      )}

      <div className="doc-filters">
        <div className="searchbar doc-search">
          <span className="search-icon" aria-hidden="true">
            <SearchIcon />
          </span>
          <input
            className="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search vendor, invoice no, note…"
          />
        </div>

        <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category">
          <option value="">All categories</option>
          {DOC_CATEGORIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>

        <select value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month">
          <option value="">All months</option>
          {months.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>

        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
          {STATUSES.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>

        <a className="btn-ghost" href={`/api/docs/export?${query}`} download>
          Export CSV
        </a>
      </div>

      {error && <div className="bank-error">{error}</div>}

      {loading ? (
        <div className="empty-state">Loading…</div>
      ) : docs.length === 0 ? (
        <div className="empty-state">
          {filtered ? 'Nothing matches those filters.' : 'No documents yet.'}
          {!filtered && (
            <div className="detail">
              <button className="btn" onClick={onScan}>
                Scan your first one
              </button>
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="doc-table-wrap">
            <table className="doc-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Vendor</th>
                  <th>Category</th>
                  <th>Invoice no.</th>
                  <th className="num">Amount</th>
                  <th>Due</th>
                  <th>Status</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {docs.map((doc) => {
                  const st = statusOf(doc, today);
                  const open = openId === doc._id;

                  return [
                    <tr key={doc._id} className={`doc-row${open ? ' open' : ''}${doc.paid ? ' is-paid' : ''}`}>
                      <td data-label="Date">{formatDate(doc.docDate)}</td>
                      <td data-label="Vendor" className="vendor">
                        <button className="link-like" onClick={() => setOpenId(open ? null : doc._id)}>
                          {doc.vendor}
                        </button>
                        {doc.needsReview && <span className="review-tag">Review</span>}
                        {doc.possibleDuplicateOf && <span className="review-tag dup">Possible duplicate</span>}
                      </td>
                      <td data-label="Category">
                        <span className="tag">{doc.category}</span>
                      </td>
                      <td data-label="Invoice no.">{doc.invoiceNo || '—'}</td>
                      <td data-label="Amount" className="num">
                        {money(doc.amount, doc.currency)}
                      </td>
                      <td data-label="Due">{formatDate(doc.dueDate)}</td>
                      <td data-label="Status">
                        <span className={`status ${st.tone}`}>{st.label}</span>
                      </td>
                      <td className="doc-actions">
                        {doc.needsReview && (
                          <button
                            className="approve"
                            onClick={() => approve(doc)}
                            title="Mark as checked"
                          >
                            Looks right
                          </button>
                        )}
                        {doc.dueDate && !doc.paid && (
                          <a className="ghost-icon" href={`/api/docs/${doc._id}/ics`} title="Add to Calendar">
                            📅
                          </a>
                        )}
                        <button
                          className={`ghost-icon${doc.paid ? ' on' : ''}`}
                          onClick={() => togglePaid(doc)}
                          title={doc.paid ? 'Mark unpaid' : 'Mark paid'}
                          aria-label={doc.paid ? 'Mark unpaid' : 'Mark paid'}
                        >
                          ✓
                        </button>
                        <button
                          className="ghost-icon danger"
                          onClick={() => remove(doc)}
                          title="Delete"
                          aria-label={`Delete ${doc.vendor}`}
                        >
                          ✕
                        </button>
                      </td>
                    </tr>,
                    open && (
                      <tr key={`${doc._id}-edit`} className="doc-detail-row">
                        <td colSpan={8}>
                          <DocEditor
                            doc={doc}
                            onCancel={() => setOpenId(null)}
                            onSaved={() => {
                              setOpenId(null);
                              load();
                            }}
                          />
                        </td>
                      </tr>
                    ),
                  ];
                })}
              </tbody>
            </table>
          </div>

          <div className="doc-foot">
            <span>
              {docs.length} document{docs.length === 1 ? '' : 's'}
              {Object.keys(shown).length > 0 && ` · ${moneyMap(shown)}`}
            </span>
            <button className="btn" onClick={onScan}>
              Scan another
            </button>
          </div>
        </>
      )}
    </div>
  );
}
