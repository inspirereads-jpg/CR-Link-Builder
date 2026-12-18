const { planIngest, normalizeImage, textHash, summarize, UNKNOWN_VENDOR, MAX_TEXT } = require('../lib/ingest');

// A real JPEG begins FF D8 FF, which is "/9j/" in base64.
const JPEG_B64 = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/';

const INVOICE_TEXT = [
  'INVOICE',
  'ACME STUDIO',
  'Invoice no.',
  'INV-0042',
  'Issued',
  '19 Sept 2026',
  'Due',
  '4 Oct 2026',
  'Total',
  '₹1,000.00',
].join('\n');

describe('planIngest', () => {
  test('turns Apple-style text into a document ready for review', () => {
    const plan = planIngest({ text: INVOICE_TEXT });

    expect(plan.error).toBeUndefined();
    expect(plan.input).toMatchObject({
      vendor: 'ACME STUDIO',
      invoiceNo: 'INV-0042',
      docDate: '2026-09-19',
      dueDate: '2026-10-04',
      amount: 1000,
      currency: 'INR',
    });
    expect(plan.extras).toMatchObject({ needsReview: true, source: 'shortcut' });
    expect(plan.extras.textHash).toMatch(/^[0-9a-f]{64}$/);
  });

  test('keeps the full text so the review screen can show what was read', () => {
    expect(planIngest({ text: INVOICE_TEXT }).input.rawText).toBe(INVOICE_TEXT);
  });

  test('gives a one-line summary for the Shortcut notification', () => {
    expect(planIngest({ text: INVOICE_TEXT }).summary).toBe('ACME STUDIO · INR 1000.00 · due 2026-10-04');
  });

  test('refuses nothing it can make sense of: an unreadable vendor becomes a placeholder', () => {
    const plan = planIngest({ text: '12345 67890 ₹ 99.00' });
    expect(plan.error).toBeUndefined();
    expect(plan.input.vendor).toBe(UNKNOWN_VENDOR);
    expect(plan.identified).toBe(false);
    expect(plan.extras.needsReview).toBe(true);
  });

  test('empty, blank or missing text is an error with a hint about the likely cause', () => {
    for (const body of [{}, { text: '' }, { text: '   \n  ' }, { text: 'ab' }, null, undefined]) {
      const plan = planIngest(body);
      expect(plan.error).toMatch(/Extract Text from Image/);
      expect(plan.input).toBeUndefined();
    }
  });

  test('accepts the text under other likely key names', () => {
    for (const key of ['ocr', 'content', 'body', 'extracted']) {
      expect(planIngest({ [key]: INVOICE_TEXT }).input.vendor).toBe('ACME STUDIO');
    }
  });

  test('a non-string text is treated as missing, not crashed on', () => {
    expect(planIngest({ text: { nested: 'object' } }).error).toBeTruthy();
    expect(planIngest({ text: 12345678 }).error).toBeTruthy();
  });

  test('caps the stored text', () => {
    const plan = planIngest({ text: `ACME\n${'word '.repeat(10000)}` });
    expect(plan.input.rawText.length).toBeLessThanOrEqual(MAX_TEXT);
  });

  test('a good photo comes through as a JPEG data URL', () => {
    const plan = planIngest({ text: INVOICE_TEXT, image: JPEG_B64 });
    expect(plan.input.image).toBe(`data:image/jpeg;base64,${JPEG_B64}`);
  });

  test('a photo that is not a JPEG is rejected with an actionable message', () => {
    const plan = planIngest({ text: INVOICE_TEXT, image: 'PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==' });
    expect(plan.error).toMatch(/JPEG/);
  });

  test('no photo is fine — the text alone is enough', () => {
    expect(planIngest({ text: INVOICE_TEXT }).input.image).toBe('');
  });
});

describe('normalizeImage', () => {
  test('accepts raw base64 and a data URL alike', () => {
    const expected = `data:image/jpeg;base64,${JPEG_B64}`;
    expect(normalizeImage(JPEG_B64)).toBe(expected);
    expect(normalizeImage(`data:image/jpeg;base64,${JPEG_B64}`)).toBe(expected);
    expect(normalizeImage(`data:image/jpg;base64,${JPEG_B64}`)).toBe(expected);
  });

  test('strips the line breaks Shortcuts puts in base64 by default', () => {
    const wrapped = `${JPEG_B64.slice(0, 20)}\n${JPEG_B64.slice(20, 50)}\r\n${JPEG_B64.slice(50)}`;
    expect(normalizeImage(wrapped)).toBe(`data:image/jpeg;base64,${JPEG_B64}`);
  });

  test('judges by content, not by the label it claims', () => {
    // Labelled a JPEG, but it is HTML — the base64 does not start with /9j/.
    expect(normalizeImage('data:image/jpeg;base64,PGh0bWw+PHNjcmlwdD4=')).toBeNull();
    expect(normalizeImage('iVBORw0KGgoAAAANSUhEUg==')).toBeNull(); // a PNG
  });

  test('rejects anything that is not base64 at all', () => {
    expect(normalizeImage('/9j/ not base64 !!')).toBeNull();
    expect(normalizeImage('https://example.com/x.jpg')).toBeNull();
    expect(normalizeImage(42)).toBeNull();
    expect(normalizeImage({})).toBeNull();
  });

  test('none sent is not an error', () => {
    expect(normalizeImage(undefined)).toBe('');
    expect(normalizeImage(null)).toBe('');
    expect(normalizeImage('')).toBe('');
  });
});

describe('textHash', () => {
  test('is stable and ignores case and spacing, so a re-send is recognised', () => {
    expect(textHash('ACME  Studio\nTotal ₹100')).toBe(textHash('acme studio total ₹100'));
  });

  test('different documents hash differently', () => {
    expect(textHash('ACME Total ₹100')).not.toBe(textHash('ACME Total ₹200'));
  });
});

describe('summarize', () => {
  test('omits what is not known', () => {
    expect(summarize({ vendor: 'Shop' })).toBe('Shop');
    expect(summarize({ vendor: 'Shop', amount: 5, currency: 'USD' })).toBe('Shop · USD 5.00');
  });
});
