const {
  isDateString,
  sanitizeDoc,
  validateImage,
  buildDocQuery,
  computeStats,
  buildIcs,
  toCsv,
} = require('../lib/docs');

describe('isDateString', () => {
  test('accepts real dates only', () => {
    expect(isDateString('2026-09-15')).toBe(true);
    expect(isDateString('2026-02-30')).toBe(false);
    expect(isDateString('15/09/2026')).toBe(false);
    expect(isDateString('')).toBe(false);
    expect(isDateString(null)).toBe(false);
  });
});

describe('sanitizeDoc', () => {
  const good = { vendor: 'Sharma Electronics', amount: '1,234.5', docDate: '2026-09-15' };

  test('accepts a minimal document and fills defaults', () => {
    const r = sanitizeDoc(good);
    expect(r.ok).toBe(true);
    expect(r.value).toMatchObject({
      vendor: 'Sharma Electronics',
      amount: 1234.5,
      currency: 'INR',
      docType: 'other',
      category: 'Other',
      paid: false,
    });
  });

  test('a vendor is required on create', () => {
    const r = sanitizeDoc({ amount: 10 });
    expect(r.ok).toBe(false);
    expect(r.errors.join()).toMatch(/vendor/);
  });

  test('rejects impossible dates instead of storing them', () => {
    expect(sanitizeDoc({ ...good, dueDate: '2026-02-30' }).ok).toBe(false);
    expect(sanitizeDoc({ ...good, dueDate: 'next friday' }).ok).toBe(false);
  });

  test('an empty due date is allowed and stored as empty', () => {
    expect(sanitizeDoc({ ...good, dueDate: '' }).value.dueDate).toBe('');
  });

  test('rejects negative and absurd amounts', () => {
    expect(sanitizeDoc({ ...good, amount: -5 }).ok).toBe(false);
    expect(sanitizeDoc({ ...good, amount: 1e12 }).ok).toBe(false);
    expect(sanitizeDoc({ ...good, amount: 'lots' }).ok).toBe(false);
  });

  test('rounds to two decimals', () => {
    expect(sanitizeDoc({ ...good, amount: 10.999 }).value.amount).toBe(11);
  });

  test('unknown categories, types and currencies fall back rather than being stored', () => {
    const r = sanitizeDoc({ ...good, category: 'Hacking', docType: 'x', currency: 'rupees' });
    expect(r.value).toMatchObject({ category: 'Other', docType: 'other', currency: 'INR' });
  });

  test('normalises currency and GSTIN case', () => {
    const r = sanitizeDoc({ ...good, currency: 'usd', gstin: ' 27abcde1234f1z5 ' });
    expect(r.value.currency).toBe('USD');
    expect(r.value.gstin).toBe('27ABCDE1234F1Z5');
  });

  test('clamps over-long text', () => {
    const r = sanitizeDoc({ ...good, note: 'x'.repeat(5000) });
    expect(r.value.note.length).toBe(2000);
  });

  test('ignores keys it does not know, so nothing sneaks into the document', () => {
    const r = sanitizeDoc({ ...good, _id: 'abc', $set: { admin: true }, createdAt: 1 });
    expect(r.value).not.toHaveProperty('_id');
    expect(r.value).not.toHaveProperty('$set');
    expect(r.value).not.toHaveProperty('createdAt');
  });

  describe('partial updates', () => {
    test('return only the keys that were sent', () => {
      const r = sanitizeDoc({ paid: true }, { partial: true });
      expect(r.value).toEqual({ paid: true });
    });

    test('do not require a vendor', () => {
      expect(sanitizeDoc({ note: 'hi' }, { partial: true }).ok).toBe(true);
    });

    test('still validate what they send', () => {
      expect(sanitizeDoc({ dueDate: 'soon' }, { partial: true }).ok).toBe(false);
    });

    test('can clear a due date without touching anything else', () => {
      expect(sanitizeDoc({ dueDate: '' }, { partial: true }).value).toEqual({ dueDate: '' });
    });
  });
});

describe('validateImage', () => {
  test('empty is fine — a document without a photo', () => {
    expect(validateImage('').ok).toBe(true);
    expect(validateImage(undefined).ok).toBe(true);
  });

  test('accepts a JPEG data URL', () => {
    expect(validateImage('data:image/jpeg;base64,/9j/4AAQ').ok).toBe(true);
  });

  test('rejects anything that is not a JPEG data URL', () => {
    expect(validateImage('https://evil.example/x.jpg').ok).toBe(false);
    expect(validateImage('data:text/html;base64,PHNjcmlwdD4=').ok).toBe(false);
    expect(validateImage('data:image/svg+xml;base64,PHN2Zz4=').ok).toBe(false);
    expect(validateImage(42).ok).toBe(false);
  });

  test('rejects oversize images', () => {
    expect(validateImage(`data:image/jpeg;base64,${'A'.repeat(1_600_000)}`).ok).toBe(false);
  });
});

describe('buildDocQuery', () => {
  const today = '2026-09-20';

  test('no filters, no constraints', () => {
    expect(buildDocQuery({})).toEqual({});
  });

  test('filters by category and ignores unknown ones', () => {
    expect(buildDocQuery({ category: 'Food' })).toEqual({ category: 'Food' });
    expect(buildDocQuery({ category: 'Bogus' })).toEqual({});
  });

  test('a month is a string range on the calendar date', () => {
    expect(buildDocQuery({ month: '2026-09' }).docDate).toEqual({
      $gte: '2026-09-01',
      $lte: '2026-09-31',
    });
    expect(buildDocQuery({ month: 'september' })).toEqual({});
  });

  test('overdue means unpaid with a due date before today', () => {
    const { $and } = buildDocQuery({ status: 'overdue', today });
    expect($and).toContainEqual({ paid: { $ne: true } });
    expect($and).toContainEqual({ dueDate: { $gt: '', $lt: today } });
  });

  test('due-soon is unpaid and due within the next week, inclusive', () => {
    const { $and } = buildDocQuery({ status: 'due-soon', today });
    expect($and).toContainEqual({ dueDate: { $gte: today, $lte: '2026-09-27' } });
  });

  test('paid filters on the flag', () => {
    expect(buildDocQuery({ status: 'paid' })).toEqual({ paid: true });
  });

  test('"unpaid" includes documents that never had the field', () => {
    expect(buildDocQuery({ status: 'unpaid' }).$and).toContainEqual({ paid: { $ne: true } });
  });

  test('search escapes regex characters', () => {
    const { $and } = buildDocQuery({ q: 'a+b (c)' });
    const re = $and[0].$or[0].vendor;
    expect(re.test('a+b (c)')).toBe(true);
    expect(re.test('aab c')).toBe(false);
  });

  test('a bad "today" falls back instead of poisoning the query', () => {
    expect(() => buildDocQuery({ status: 'overdue', today: "'; drop" })).not.toThrow();
  });
});

describe('computeStats', () => {
  const today = '2026-09-20';
  const docs = [
    { amount: 100, currency: 'INR', docDate: '2026-09-05', dueDate: '2026-09-10', paid: false },
    { amount: 250, currency: 'INR', docDate: '2026-09-12', dueDate: '2026-09-22', paid: false },
    { amount: 40, currency: 'USD', docDate: '2026-09-15', dueDate: '', paid: false },
    { amount: 500, currency: 'INR', docDate: '2026-08-30', dueDate: '2026-09-01', paid: true },
  ];

  test('counts overdue and due-soon among unpaid only', () => {
    const s = computeStats(docs, today);
    expect(s.overdue).toBe(1); // 09-10 is past; the paid one does not count
    expect(s.dueSoon).toBe(1); // 09-22 is inside the next 7 days
  });

  test('sums per currency, never across them', () => {
    const s = computeStats(docs, today);
    expect(s.spentThisMonth).toEqual({ INR: 350, USD: 40 });
    expect(s.unpaid).toEqual({ INR: 350, USD: 40 });
  });

  test('a paid document leaves the unpaid total but stays in the month it belongs to', () => {
    const s = computeStats(docs, today);
    expect(s.unpaid.INR).toBe(350); // the paid 500 is excluded
    expect(s.total).toBe(4);
  });

  test('empty input is all zeros', () => {
    expect(computeStats([], today)).toEqual({
      total: 0,
      spentThisMonth: {},
      unpaid: {},
      overdue: 0,
      dueSoon: 0,
      needsReview: 0,
    });
  });

  test('counts documents waiting for review, whether or not they are paid', () => {
    const s = computeStats(
      [
        { amount: 10, currency: 'INR', needsReview: true },
        { amount: 20, currency: 'INR', needsReview: true, paid: true },
        { amount: 30, currency: 'INR', needsReview: false },
        { amount: 40, currency: 'INR' },
      ],
      today,
    );
    expect(s.needsReview).toBe(2);
  });
});

describe('review flow', () => {
  test('"review" filters to documents flagged for review', () => {
    expect(buildDocQuery({ status: 'review' })).toEqual({ needsReview: true });
  });

  test('the editor can clear the flag, and a partial update sends nothing else', () => {
    const r = sanitizeDoc({ needsReview: false }, { partial: true });
    expect(r.value).toEqual({ needsReview: false });
  });

  test('the flag is coerced to a boolean, never stored as arbitrary data', () => {
    expect(sanitizeDoc({ needsReview: 'yes' }, { partial: true }).value.needsReview).toBe(true);
    expect(sanitizeDoc({ needsReview: 0 }, { partial: true }).value.needsReview).toBe(false);
  });

  // The fields only the server may set must not be forgeable via POST /api/docs.
  test('source, text fingerprint and duplicate link cannot be set through validation', () => {
    const r = sanitizeDoc({
      vendor: 'Shop',
      source: 'shortcut',
      textHash: 'abc',
      possibleDuplicateOf: 'x',
    });
    expect(r.value).not.toHaveProperty('source');
    expect(r.value).not.toHaveProperty('textHash');
    expect(r.value).not.toHaveProperty('possibleDuplicateOf');
  });
});

describe('validateImage content check', () => {
  test('a data URL that merely claims to be a JPEG is refused', () => {
    expect(validateImage('data:image/jpeg;base64,PGh0bWw+').ok).toBe(false);
  });

  test('a real JPEG signature is accepted', () => {
    expect(validateImage('data:image/jpeg;base64,/9j/4AAQSkZJRg==').ok).toBe(true);
  });
});

describe('buildIcs', () => {
  const doc = {
    _id: 'abc123',
    vendor: 'BESCOM',
    amount: 1845.5,
    currency: 'INR',
    dueDate: '2026-09-20',
    invoiceNo: '88231190',
  };
  const ics = buildIcs(doc, new Date('2026-09-15T10:00:00Z'));

  test('is a well-formed all-day event on the due date', () => {
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('DTSTART;VALUE=DATE:20260920');
    expect(ics).toContain('DTEND;VALUE=DATE:20260921');
    expect(ics).toContain('SUMMARY:Pay BESCOM INR 1845.50');
    expect(ics.trimEnd().endsWith('END:VCALENDAR')).toBe(true);
  });

  test('uses CRLF line endings, as the format requires', () => {
    expect(ics).toContain('\r\n');
    expect(ics.replace(/\r\n/g, '')).not.toContain('\n');
  });

  test('carries two alerts: 9am the day before and 9am the day of', () => {
    expect((ics.match(/BEGIN:VALARM/g) || []).length).toBe(2);
    expect(ics).toContain('TRIGGER:-PT15H');
    expect(ics).toContain('TRIGGER:PT9H');
  });

  test('has a stable UID so re-adding updates rather than duplicates', () => {
    expect(ics).toContain('UID:abc123-due@cr7');
  });

  test('escapes characters that would break a line', () => {
    const tricky = buildIcs({ ...doc, vendor: 'A, B; C', note: 'line1\nline2' });
    expect(tricky).toContain('SUMMARY:Pay A\\, B\\; C');
    expect(tricky).toContain('line1\\nline2');
  });

  test('folds lines longer than 75 octets', () => {
    const long = buildIcs({ ...doc, note: 'x'.repeat(300) });
    for (const line of long.split('\r\n')) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
  });

  test('no due date, no event', () => {
    expect(buildIcs({ ...doc, dueDate: '' })).toBeNull();
    expect(buildIcs(null)).toBeNull();
  });
});

describe('toCsv', () => {
  const docs = [
    { docDate: '2026-09-15', vendor: 'Sharma, Electronics', amount: 590, currency: 'INR', paid: false, note: 'said "hi"' },
  ];
  const csv = toCsv(docs);

  test('starts with a BOM so Excel reads UTF-8', () => {
    expect(csv.charCodeAt(0)).toBe(0xfeff);
  });

  test('has a header and one row per document', () => {
    const lines = csv.trimEnd().split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('Vendor');
  });

  test('quotes commas and doubles embedded quotes', () => {
    expect(csv).toContain('"Sharma, Electronics"');
    expect(csv).toContain('"said ""hi"""');
  });

  test('neutralises spreadsheet formula injection from scanned text', () => {
    const evil = toCsv([{ vendor: '=HYPERLINK("http://evil","x")', paid: false }]);
    expect(evil).not.toMatch(/,=HYPERLINK/);
    expect(evil).toContain("'=HYPERLINK");
  });

  test('writes paid as yes/no', () => {
    expect(csv).toContain(',no,');
  });
});
