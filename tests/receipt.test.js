const {
  parseReceipt,
  parseAmountToken,
  findDates,
  fixOcrDigits,
  addDays,
} = require('../lib/receipt');

const GST_INVOICE = `SHARMA ELECTRONICS
Shop 12, MG Road, Pune 411001
GSTIN: 27ABCDE1234F1Z5
TAX INVOICE
Invoice No: INV-2026/0142
Invoice Date: 15/09/2026
Due Date: 30/09/2026
Item Qty Rate Amount
USB Cable 2 250.00 500.00
Sub Total 500.00
CGST @9% 45.00
SGST @9% 45.00
Round off 0.00
Grand Total ₹ 590.00`;

const RESTAURANT = `Cafe Coffee Day
Receipt No 4432
Date: 12-Sep-2026 08:45 PM
Masala Dosa 120.00
Filter Coffee 60.00
Total 180.00
Thank you visit again`;

const UTILITY_BILL = `BESCOM
Electricity Bill
Bill No: 88231190
Bill Date: 05/09/2026
Due Date: 20/09/2026
Amount Payable: Rs. 1,845.50`;

const NET_30 = `Acme Design Studio
Invoice # 1007
Date: 2026-09-01
Payment terms: Net 30
Total Due USD 1,200.00`;

describe('parseReceipt on realistic documents', () => {
  test('GST invoice: every field', () => {
    const r = parseReceipt(GST_INVOICE);
    expect(r).toMatchObject({
      docType: 'invoice',
      vendor: 'SHARMA ELECTRONICS',
      invoiceNo: 'INV-2026/0142',
      docDate: '2026-09-15',
      dueDate: '2026-09-30',
      amount: 590,
      currency: 'INR',
      gstin: '27ABCDE1234F1Z5',
      tax: 90,
      category: 'Shopping',
    });
  });

  test('restaurant receipt: no due date, food category', () => {
    const r = parseReceipt(RESTAURANT);
    expect(r).toMatchObject({
      docType: 'receipt',
      vendor: 'Cafe Coffee Day',
      docDate: '2026-09-12',
      dueDate: null,
      amount: 180,
      category: 'Food',
    });
  });

  test('utility bill: due date and Indian-format amount', () => {
    const r = parseReceipt(UTILITY_BILL);
    expect(r).toMatchObject({
      docType: 'bill',
      vendor: 'BESCOM',
      invoiceNo: '88231190',
      docDate: '2026-09-05',
      dueDate: '2026-09-20',
      amount: 1845.5,
      category: 'Utilities',
    });
  });

  test('"Net 30" terms become a real due date', () => {
    const r = parseReceipt(NET_30);
    expect(r.docDate).toBe('2026-09-01');
    expect(r.dueDate).toBe('2026-10-01');
    expect(r.sources.dueDate).toBe('terms');
    expect(r.amount).toBe(1200);
    expect(r.currency).toBe('USD');
  });

  test('reports which fields are guesses so the UI can flag them', () => {
    const r = parseReceipt(GST_INVOICE);
    expect(r.sources.amount).toBe('label');
    expect(r.sources.docDate).toBe('label');
    expect(r.sources.vendor).toBe('guess');
  });
});

// Regression fixture from a real failed scan of a clean two-column digital
// invoice. Names and amounts are invented, but the layout and every reader
// mistake are kept: the wide gaps that merge left and right columns onto one
// line, "INVOICE" split as "INVOIC E", and the rupee sign printed as "$".
const TWO_COLUMN_INVOICE = [
  'Invoice no. INV-0001',
  `INVOIC E${' '.repeat(54)}Issued 19 Sept 2026`,
  `ACME STUDIO${' '.repeat(90)}Due 4 Oct 2026`,
  'Period 1 Sept 2026 - 30 Sept 2026',
  `FROM${' '.repeat(58)}BILL TO`,
  'CLIENT',
  `DESCRIPTION${' '.repeat(60)}QTY${' '.repeat(12)}RATE${' '.repeat(12)}AMOUNT`,
  `Design work${' '.repeat(70)}2 hrs${' '.repeat(10)}$500.00${' '.repeat(10)}$1,000.00`,
  `Subtotal${' '.repeat(50)}$1,000.00`,
  `Total${' '.repeat(52)}$1,000.00`,
].join('\n');

describe('parseReceipt on a two-column digital invoice (real failure)', () => {
  const r = parseReceipt(TWO_COLUMN_INVOICE);

  test('the vendor is the name under the title, not the merged title-and-date line', () => {
    expect(r.vendor).toBe('ACME STUDIO');
  });

  test('a split title like "INVOIC E" is still recognised as a title, not a vendor', () => {
    expect(r.vendor).not.toMatch(/invoic/i);
  });

  test('a merged line never leaks a date or label into the vendor', () => {
    expect(r.vendor).not.toMatch(/issued|due|\d{4}/i);
  });

  test('reads the issue date from "Issued" as a labelled date, and the due date', () => {
    expect(r.docDate).toBe('2026-09-19');
    expect(r.sources.docDate).toBe('label');
    expect(r.dueDate).toBe('2026-10-04');
  });

  test('ignores the billing period when choosing the invoice date', () => {
    expect(r.docDate).not.toBe('2026-09-01');
  });

  test('finds the total and the invoice number', () => {
    expect(r.amount).toBe(1000);
    expect(r.invoiceNo).toBe('INV-0001');
    expect(r.docType).toBe('invoice');
  });

  // The on-device reader cannot recognise ₹ and prints it as "$". Reporting
  // that as USD would mislabel every rupee invoice, so a bare "$" is treated
  // as unreliable and the currency is flagged for you to confirm.
  test('a bare "$" is not trusted as dollars — currency is a flagged guess', () => {
    expect(r.currency).toBe('INR');
    expect(r.sources.currency).toBe('guess');
  });
});

// Apple's on-device reader (Live Text, used by the iPhone Shortcut) returns one
// line per text block, in reading order, with the rupee sign intact. A
// two-column page therefore arrives with every label on one line and its value
// on the next — the opposite shape from the in-page reader, which glues
// columns together. Samples are invented but follow that shape.
const APPLE_INVOICE = [
  'INVOICE',
  'ACME STUDIO',
  'Invoice no.',
  'INV-0042',
  'Issued',
  '19 Sept 2026',
  'Due',
  '4 Oct 2026',
  'Period',
  '1 Sept 2026 – 30 Sept 2026',
  'FROM',
  'BILL TO',
  'CLIENT',
  'DESCRIPTION',
  'QTY',
  'RATE',
  'AMOUNT',
  'Design work',
  '2 hrs',
  '₹500.00',
  '₹1,000.00',
  'Subtotal',
  '₹1,000.00',
  'Total',
  '₹1,000.00',
].join('\n');

const APPLE_BILL = [
  'BESCOM',
  'Electricity Bill',
  'Bill No',
  '88231190',
  'Bill Date',
  '05/09/2026',
  'Due Date',
  '20/09/2026',
  'Amount Payable',
  '₹ 1,845.50',
].join('\n');

describe('parseReceipt on Apple Live Text style input (label and value on separate lines)', () => {
  test('digital invoice: every field, with the rupee sign trusted', () => {
    const r = parseReceipt(APPLE_INVOICE);
    expect(r).toMatchObject({
      vendor: 'ACME STUDIO',
      invoiceNo: 'INV-0042',
      docDate: '2026-09-19',
      dueDate: '2026-10-04',
      amount: 1000,
      currency: 'INR',
      docType: 'invoice',
    });
    expect(r.sources.currency).toBe('label');
  });

  test('utility bill: bill number, both dates and the payable amount', () => {
    const r = parseReceipt(APPLE_BILL);
    expect(r).toMatchObject({
      vendor: 'BESCOM',
      invoiceNo: '88231190',
      docDate: '2026-09-05',
      dueDate: '2026-09-20',
      amount: 1845.5,
      currency: 'INR',
    });
  });

  test('a label whose value is on the next line is not read as the value itself', () => {
    expect(parseReceipt(APPLE_INVOICE).invoiceNo).not.toMatch(/^(no|number)$/i);
  });

  test('the billing period is not mistaken for the invoice date', () => {
    expect(parseReceipt(APPLE_INVOICE).docDate).not.toBe('2026-09-01');
  });
});

describe('currency detection', () => {
  test('an explicit USD marker is trusted', () => {
    const r = parseReceipt('Acme\nTotal Due USD 1,200.00');
    expect(r.currency).toBe('USD');
    expect(r.sources.currency).toBe('label');
  });

  test('the rupee symbol and "Rs" are trusted', () => {
    expect(parseReceipt('Shop\nTotal ₹ 100.00').currency).toBe('INR');
    expect(parseReceipt('Shop\nTotal Rs. 100.00').sources.currency).toBe('label');
  });

  test('euro and pound markers are trusted', () => {
    expect(parseReceipt('Shop\nTotal EUR 50.00').currency).toBe('EUR');
    expect(parseReceipt('Shop\nTotal £50.00').currency).toBe('GBP');
  });

  test('an explicit marker wins over a stray "$"', () => {
    expect(parseReceipt('Shop\nTotal Rs. 100.00\nNote: $ ignored').currency).toBe('INR');
  });
});

describe('parseReceipt on messy OCR', () => {
  test('repairs O-for-zero inside dates and amounts', () => {
    const r = parseReceipt('Shop\nInvoice Date: 15/O9/2O26\nTotal 1,234.OO');
    expect(r.docDate).toBe('2026-09-15');
    expect(r.amount).toBe(1234);
  });

  test('a value that wrapped onto the next line is still found', () => {
    const r = parseReceipt('Big Bazaar\nInvoice Date:\n15/09/2026\nGrand Total\n₹ 2,450.00');
    expect(r.docDate).toBe('2026-09-15');
    expect(r.amount).toBe(2450);
  });

  test('never treats a percentage as the total', () => {
    const r = parseReceipt('Store\nGST @18%\nTotal 118.00');
    expect(r.amount).toBe(118);
  });

  test('ignores subtotal and round-off lines when finding the total', () => {
    const r = parseReceipt('Store\nSub Total 1000.00\nRound off 0.40\nTotal 1000.00');
    expect(r.amount).toBe(1000);
  });

  test('falls back to the largest figure when nothing is labelled, flagged as a guess', () => {
    const r = parseReceipt('Corner Shop\nTea 20.00\nSamosa 45.50\n');
    expect(r.amount).toBe(45.5);
    expect(r.sources.amount).toBe('guess');
  });

  test('a phone number is not mistaken for money', () => {
    const r = parseReceipt('Kiran Store\nPh: 9876543210\nTotal 75.00');
    expect(r.amount).toBe(75);
  });

  test('a GSTIN is not mistaken for an amount', () => {
    const r = parseReceipt('Shop\nGSTIN 27ABCDE1234F1Z5\nTotal 300.00');
    expect(r.amount).toBe(300);
  });

  test('a tax larger than the bill is dropped as a misread', () => {
    const r = parseReceipt('Shop\nCGST 900.00\nTotal 100.00');
    expect(r.tax).toBeNull();
  });
});

describe('parseReceipt degrades gracefully', () => {
  test('empty and junk input never throws and returns every key', () => {
    for (const input of ['', '   ', null, undefined, '!!! ??? ###', 12345]) {
      const r = parseReceipt(input);
      expect(r).toHaveProperty('vendor');
      expect(r).toHaveProperty('amount');
      expect(r.sources).toBeDefined();
    }
  });

  test('missing fields come back null, not invented', () => {
    const r = parseReceipt('just some words with no numbers at all');
    expect(r.amount).toBeNull();
    expect(r.docDate).toBeNull();
    expect(r.dueDate).toBeNull();
  });

  test('defaults the currency but marks it as a guess', () => {
    const r = parseReceipt('Shop\nTotal 100.00');
    expect(r.currency).toBe('INR');
    expect(r.sources.currency).toBe('guess');
  });
});

describe('findDates', () => {
  const iso = (s, dayFirst) => findDates(s, dayFirst).map((d) => d.iso);

  test('numeric dates are day-first by default', () => {
    expect(iso('05/09/2026')).toEqual(['2026-09-05']);
  });

  test('month-first when told to', () => {
    expect(iso('05/09/2026', false)).toEqual(['2026-05-09']);
  });

  test('an impossible day-first reading flips to month-first', () => {
    expect(iso('09/25/2026')).toEqual(['2026-09-25']);
  });

  test('handles the common written forms', () => {
    expect(iso('15 Sep 2026')).toEqual(['2026-09-15']);
    expect(iso('15-Sep-26')).toEqual(['2026-09-15']);
    expect(iso('Sep 15, 2026')).toEqual(['2026-09-15']);
    expect(iso('2026-09-15')).toEqual(['2026-09-15']);
    expect(iso('15.09.2026')).toEqual(['2026-09-15']);
  });

  test('rejects dates that do not exist', () => {
    expect(iso('31/02/2026')).toEqual([]);
    expect(iso('45/13/2026')).toEqual([]);
  });

  test('does not read a time as a date', () => {
    expect(iso('Time 08:45:30')).toEqual([]);
  });

  test('finds more than one date on a line, in order', () => {
    expect(iso('Issued 01/09/2026 due 30/09/2026')).toEqual(['2026-09-01', '2026-09-30']);
  });
});

describe('parseAmountToken', () => {
  test('plain, thousands and Indian lakh grouping', () => {
    expect(parseAmountToken('1234')).toBe(1234);
    expect(parseAmountToken('1,234.50')).toBe(1234.5);
    expect(parseAmountToken('12,34,567.00')).toBe(1234567);
  });

  test('european decimal comma', () => {
    expect(parseAmountToken('1.234,50')).toBe(1234.5);
    expect(parseAmountToken('12,5')).toBe(12.5);
  });

  test('non-numbers are NaN', () => {
    expect(parseAmountToken('abc')).toBeNaN();
  });
});

describe('fixOcrDigits', () => {
  test('repairs number-shaped tokens only', () => {
    expect(fixOcrDigits('15/O9/2O26')).toBe('15/09/2026');
    expect(fixOcrDigits('1,234.OO')).toBe('1,234.00');
  });

  test('leaves ordinary words and ids alone', () => {
    expect(fixOcrDigits('Total Oil Ill')).toBe('Total Oil Ill');
    expect(fixOcrDigits('INV-2026/0142')).toBe('INV-2026/0142');
  });
});

describe('addDays', () => {
  test('crosses month and year boundaries', () => {
    expect(addDays('2026-09-01', 30)).toBe('2026-10-01');
    expect(addDays('2026-12-20', 15)).toBe('2027-01-04');
  });
});
