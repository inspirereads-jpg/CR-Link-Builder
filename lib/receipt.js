// Turn the raw text of a scanned receipt, invoice or bill into fields.
//
// Pure functions, no DOM and no network, so the same code runs in the browser
// (to pre-fill the confirm screen) and in tests. This is heuristic parsing of
// OCR output, which is messy by nature — every field therefore reports where
// it came from (`sources`), so the UI can flag the guesses for you to check
// rather than presenting a wrong number as fact.

const DEFAULT_CURRENCY = 'INR';

const DOC_CATEGORIES = [
  'Utilities',
  'Food',
  'Groceries',
  'Fuel',
  'Medical',
  'Travel',
  'Shopping',
  'Business',
  'Rent',
  'Insurance',
  'Education',
  'Other',
];

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

const MONTH_RE =
  '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';

// ---------- OCR clean-up ----------

/**
 * OCR confuses O with 0 and l/I/| with 1 inside numbers ("15/O9/2026",
 * "1,234.OO"). Repair only tokens made purely of number-ish characters that
 * already contain at least two real digits, so ordinary words are never
 * touched.
 */
function fixOcrDigits(text) {
  return text
    .split(/(\s+)/)
    .map((token) => {
      if (!/^[0-9OoIl|,./\-:]+$/.test(token)) return token;
      if ((token.match(/\d/g) || []).length < 2) return token;
      return token.replace(/[Oo]/g, '0').replace(/[Il|]/g, '1');
    })
    .join('');
}

function cleanLines(text) {
  return fixOcrDigits(String(text || ''))
    .replace(/\r/g, '')
    .split('\n')
    .map((l) => l.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean);
}

/**
 * The same text broken at wide gaps. The reader keeps the whitespace between
 * columns, so a two-column invoice arrives with the left heading and the right
 * "Issued 19 Sept 2026" glued onto one line. Collapsing that gap (as
 * cleanLines does, which is right for amounts) hides the seam; splitting on it
 * recovers each column as its own piece, in reading order.
 */
function columnSegments(text) {
  return fixOcrDigits(String(text || ''))
    .replace(/\r/g, '')
    .split('\n')
    .flatMap((line) => line.split(/\s{3,}|\t+/))
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

/** Letters only, lowercased — so "INVOIC E" and "Invoice" compare equal. */
const squash = (s) => s.replace(/[^A-Za-z]/g, '').toLowerCase();

// ---------- dates ----------

function isoDate(y, m, d) {
  if (y < 100) y += y < 70 ? 2000 : 1900;
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;

  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;

  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function addDays(iso, days) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return isoDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

// Not preceded by a digit or date separator. A capture group rather than a
// lookbehind, because older iOS Safari cannot parse lookbehind at all and this
// runs on the phone.
const P = '(^|[^\\d/.\\-])';

const DATE_PATTERNS = [
  { re: new RegExp(`${P}(\\d{1,2})[\\/.\\-](\\d{1,2})[\\/.\\-](\\d{4}|\\d{2})(?![\\d/])`, 'g'), kind: 'numeric' },
  { re: new RegExp(`${P}(\\d{4})[\\/.\\-](\\d{1,2})[\\/.\\-](\\d{1,2})(?![\\d/])`, 'g'), kind: 'iso' },
  {
    re: new RegExp(`${P}(\\d{1,2})(?:st|nd|rd|th)?[\\s\\-\\/.,]*${MONTH_RE}[a-z]*\\.?[\\s\\-\\/.,]*(\\d{4}|\\d{2})(?!\\d)`, 'gi'),
    kind: 'dmy',
  },
  { re: new RegExp(`${P}${MONTH_RE}[a-z]*\\.?\\s*(\\d{1,2})(?:st|nd|rd|th)?,?\\s*(\\d{4})(?!\\d)`, 'gi'), kind: 'mdy' },
];

/**
 * Every valid date on a line, in order. Ambiguous numeric dates (05/09/2026)
 * are read day-first, since this is built for Indian documents — a first part
 * above 12 or a second part above 12 overrides that.
 */
function findDates(line, dayFirst = true) {
  const found = [];

  for (const { re, kind } of DATE_PATTERNS) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(line))) {
      let iso = null;

      if (kind === 'numeric') {
        const a = Number(m[2]);
        const b = Number(m[3]);
        const y = Number(m[4]);
        if (a > 12) iso = isoDate(y, b, a);
        else if (b > 12) iso = isoDate(y, a, b);
        else iso = dayFirst ? isoDate(y, b, a) : isoDate(y, a, b);
      } else if (kind === 'iso') {
        iso = isoDate(Number(m[2]), Number(m[3]), Number(m[4]));
      } else if (kind === 'dmy') {
        iso = isoDate(Number(m[4]), MONTHS[m[3].slice(0, 3).toLowerCase()], Number(m[2]));
      } else {
        iso = isoDate(Number(m[4]), MONTHS[m[2].slice(0, 3).toLowerCase()], Number(m[3]));
      }

      if (iso) found.push({ iso, index: m.index });
    }
  }

  return found.sort((a, b) => a.index - b.index);
}

const DUE_LABEL =
  /\b(due\s*(?:date|on|by)?|pay(?:ment)?\s*(?:due|by|before)|last\s*date(?:\s*of\s*payment)?|payable\s*by)\b/i;

const DATE_LABEL =
  /\b(invoice\s*date|bill\s*date|date\s*of\s*(?:issue|invoice|bill)|issue\s*date|issued(?:\s*on)?|receipt\s*date|txn\s*date|transaction\s*date|order\s*date|billing\s*date|statement\s*date|dated?)\b/i;

const NOT_A_DOC_DATE = /(birth|expir|delivery|valid|mfg|manufactur|best\s*before|use\s*by|period)/i;

/** Dates on a labelled line, or on the line after it when the value wrapped. */
function labelledDates(lines, isLabel, dayFirst) {
  const out = [];
  lines.forEach((line, i) => {
    if (!isLabel(line)) return;
    let dates = findDates(line, dayFirst);
    if (dates.length === 0 && lines[i + 1]) dates = findDates(lines[i + 1], dayFirst);
    out.push(...dates.map((d) => d.iso));
  });
  return out;
}

function findDocDate(lines, dayFirst) {
  const labelled = labelledDates(
    lines,
    (l) => DATE_LABEL.test(l) && !DUE_LABEL.test(l) && !NOT_A_DOC_DATE.test(l),
    dayFirst,
  );
  if (labelled.length) return { value: labelled[0], source: 'label' };

  for (const line of lines) {
    if (DUE_LABEL.test(line) || NOT_A_DOC_DATE.test(line)) continue;
    const dates = findDates(line, dayFirst);
    if (dates.length) return { value: dates[0].iso, source: 'guess' };
  }
  return { value: null, source: null };
}

function findDueDate(lines, docDate, dayFirst) {
  const labelled = labelledDates(lines, (l) => DUE_LABEL.test(l), dayFirst);
  if (labelled.length) return { value: labelled[labelled.length - 1], source: 'label' };

  // "Net 30", "payment terms: 30 days", "due within 15 days"
  if (docDate) {
    const text = lines.join('\n');
    const m =
      text.match(/\bnet\s*[-:]?\s*(\d{1,3})\b/i) ||
      text.match(/terms?\s*[:\-]?\s*(?:net\s*)?(\d{1,3})\s*days?/i) ||
      text.match(/due\s*(?:in|within)\s*(\d{1,3})\s*days?/i);
    if (m) {
      const due = addDays(docDate, Number(m[1]));
      if (due) return { value: due, source: 'terms' };
    }
  }

  return { value: null, source: null };
}

// ---------- amounts ----------

/** "1,234.50", "12,34,567", "1234", "1.234,50" -> number, else NaN. */
function parseAmountToken(token) {
  const t = String(token).replace(/\s/g, '');
  if (!/\d/.test(t)) return NaN;

  const lastComma = t.lastIndexOf(',');
  const lastDot = t.lastIndexOf('.');

  if (lastComma !== -1 && lastDot !== -1) {
    return lastDot > lastComma
      ? parseFloat(t.replace(/,/g, ''))
      : parseFloat(t.replace(/\./g, '').replace(',', '.'));
  }
  if (lastComma !== -1) {
    return /^\d{1,3}(,\d{2,3})+$/.test(t) ? parseFloat(t.replace(/,/g, '')) : parseFloat(t.replace(',', '.'));
  }
  return parseFloat(t);
}

const CURRENCY_PREFIX = /(?:rs|inr|usd|eur|gbp)\.?\s*$/i;

/** Money-looking numbers on a line, skipping rates, date parts, times and ids. */
function amountsInLine(line) {
  const out = [];
  const re = /(\d[\d,]*(?:\.\d{1,2})?)(\s*%)?/g;
  let m;

  while ((m = re.exec(line))) {
    if (m[2]) continue; // "9%" is a rate, not an amount

    const before = line[m.index - 1];
    const after = line[m.index + m[1].length];
    if (before === '/' || after === '/' || before === ':' || after === ':') continue;

    // Part of a word or id (GSTIN, invoice number) — unless it is glued to a
    // currency word like "Rs1845".
    const glued = /[A-Za-z]/.test(before || '') && !CURRENCY_PREFIX.test(line.slice(0, m.index));
    if (glued || /[A-Za-z]/.test(after || '')) continue;

    if (m[1].replace(/\D/g, '').length > 9) continue; // phone number or id

    const value = parseAmountToken(m[1]);
    if (Number.isFinite(value)) out.push({ value, decimals: /\.\d{1,2}$/.test(m[1]) });
  }
  return out;
}

const TOTAL_TIERS = [
  /grand\s*total/i,
  /(?:net|total)\s*(?:amount\s*)?payable/i,
  /amount\s*(?:due|payable)|balance\s*due|total\s*due|amount\s*to\s*pay|pay\s*this\s*amount/i,
  /invoice\s*(?:total|amount|value)|bill\s*amount|net\s*amount|total\s*amount/i,
  /^\W*total\b/i,
];

const NOT_A_TOTAL =
  /sub\s*-?\s*total|total\s*(?:tax|gst|qty|quantity|items?|discount|savings?|cgst|sgst|igst|taxable)|taxable|round(?:ing|ed)?\s*off/i;

function findAmount(lines) {
  for (const tier of TOTAL_TIERS) {
    const values = [];

    lines.forEach((line, i) => {
      if (!tier.test(line) || NOT_A_TOTAL.test(line)) return;

      let amounts = amountsInLine(line);
      // The value sometimes wraps onto the next line.
      if (amounts.length === 0 && lines[i + 1]) amounts = amountsInLine(lines[i + 1]);
      if (amounts.length) values.push(amounts[amounts.length - 1].value);
    });

    const best = Math.max(...values, 0);
    if (best > 0) return { value: best, source: 'label' };
  }

  // No labelled total: the largest figure with decimals is usually the total.
  let max = 0;
  for (const line of lines) {
    if (NOT_A_TOTAL.test(line)) continue;
    for (const a of amountsInLine(line)) if (a.decimals && a.value > max) max = a.value;
  }
  return max > 0 ? { value: max, source: 'guess' } : { value: null, source: null };
}

/**
 * A bare "$" is deliberately NOT counted as dollars. The on-device reader has
 * no ₹ glyph and prints it as "$" (or "7", or "?"), so a rupee invoice arrives
 * looking like a dollar one — found on a real scan, where every amount read
 * "$…". Only an unambiguous marker (USD, US$, "dollars") is trusted; otherwise
 * the currency falls back to the default and is flagged for you to confirm.
 */
function findCurrency(text) {
  const counts = {
    INR: (text.match(/₹|\brs\b\.?|\binr\b/gi) || []).length,
    USD: (text.match(/\busd\b|\bus\s*\$|\bdollars?\b/gi) || []).length,
    EUR: (text.match(/€|\beur\b/gi) || []).length,
    GBP: (text.match(/£|\bgbp\b/gi) || []).length,
  };
  const [code, n] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return n > 0 ? { value: code, source: 'label' } : { value: DEFAULT_CURRENCY, source: 'guess' };
}

function findTax(lines, total) {
  const lastAmount = (line) => {
    const a = amountsInLine(line);
    return a.length ? a[a.length - 1].value : null;
  };

  const explicit = lines.filter((l) => /total\s*(?:tax|gst|vat)|tax\s*amount|gst\s*amount/i.test(l));
  for (const line of explicit) {
    const v = lastAmount(line);
    if (v) return valid(v);
  }

  const parts = lines.filter((l) => /\b(?:cgst|sgst|utgst|igst)\b/i.test(l));
  const sum = parts.reduce((s, l) => s + (lastAmount(l) || 0), 0);
  return valid(sum);

  function valid(v) {
    // A "tax" larger than the bill means a misread, not a tax.
    return v > 0 && (!total || v < total) ? Math.round(v * 100) / 100 : null;
  }
}

// ---------- text fields ----------

const VENDOR_LABEL = /^(?:sold\s*by|billed?\s*by|from|vendor|merchant|seller|store|shop|company)\s*[:\-]\s*(.{3,60})$/i;

const NOT_A_VENDOR =
  /(invoice|receipt|cash\s*memo|\bbill\b|\btax\b|gstin?|gst\s*no|\btin\b|\bpan\b|phone|\btel\b|\bmob|\bph\b|www\.|http|@|\bdate\b|\btime\b|\bno\.|address|thank|welcome|original|duplicate|\bcopy\b|customer|\bcin\b|fssai|statement)/i;

function cleanVendor(s) {
  return s
    .replace(/^[\W_]+|[\W_]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

// Words that label a piece of the page rather than name a business. Checked on
// column segments, where "Issued 19 Sept 2026" or "BILL TO" stands alone.
const LABEL_SEGMENT =
  /\b(issued|due|period|dated?|from|bill\s*to|ship\s*to|sold\s*to|description|qty|quantity|rate|amount|sub\s*-?\s*total|total|balance|payment|terms|page|item|particulars)\b/i;

// Title and boilerplate words, tested on the letters alone so a title the
// reader broke apart ("INVOIC E") is still caught.
const NOT_A_VENDOR_SQUASHED = /(invoice|receipt|cashmemo|billto|shipto|thankyou|gstin|taxinvoice)/;

function isVendorCandidate(seg) {
  const letters = (seg.match(/[A-Za-z]/g) || []).length;
  if (letters < 3 || seg.length > 60) return false;
  if (letters / seg.length < 0.55) return false;
  if (NOT_A_VENDOR.test(seg) || LABEL_SEGMENT.test(seg)) return false;
  if (NOT_A_VENDOR_SQUASHED.test(squash(seg))) return false;
  if (findDates(seg).length > 0) return false;
  return true;
}

function findVendor(lines, segments) {
  for (const line of lines.slice(0, 20)) {
    const m = line.match(VENDOR_LABEL);
    if (m) return { value: cleanVendor(m[1]), source: 'label' };
  }

  // Segments, not lines: on a two-column page the first line is often a
  // heading and a date fused together, and the real name is a segment away.
  for (const seg of segments.slice(0, 24)) {
    if (isVendorCandidate(seg)) return { value: cleanVendor(seg), source: 'guess' };
  }

  const fallback = lines.find((l) => /[A-Za-z]{3,}/.test(l));
  return fallback ? { value: cleanVendor(fallback), source: 'guess' } : { value: '', source: null };
}

function findInvoiceNo(lines) {
  const patterns = [
    /\b(?:tax\s*)?(?:invoice|inv|bill|receipt|cash\s*memo|voucher|order)\s*(?:no|number|num|id)\b\.?\s*[:.\-#]?\s*([A-Z0-9][A-Z0-9/\-_.]{2,24})/i,
    /\b(?:invoice|inv|bill|receipt)\s*#\s*([A-Z0-9][A-Z0-9/\-_.]{2,24})/i,
  ];

  // A label standing alone ("Invoice no.", "Bill No"), with the value on the
  // next line — how Apple's reader returns a two-column page.
  const labelOnly = /^(?:tax\s*)?(?:invoice|inv|bill|receipt|cash\s*memo|voucher|order)\s*(?:no|number|num|id|#)\b\.?\s*[:.\-#]?\s*$/i;
  const valueLine = /^([A-Z0-9][A-Z0-9/\-_.]{2,24})$/i;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    for (const re of patterns) {
      const m = line.match(re);
      const token = m && m[1].replace(/[.\-_/]+$/, '');
      if (token && /\d/.test(token)) return { value: token.toUpperCase(), source: 'label' };
    }

    if (labelOnly.test(line) && lines[i + 1]) {
      const m = lines[i + 1].match(valueLine);
      // Must contain a digit, or "Date" or "Amount" on the next line would
      // be taken for the number.
      if (m && /\d/.test(m[1])) return { value: m[1].replace(/[.\-_/]+$/, '').toUpperCase(), source: 'label' };
    }
  }
  return { value: '', source: null };
}

function findGstin(text) {
  const m = text.toUpperCase().match(/\b\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/);
  return m ? m[0] : '';
}

function findDocType(text) {
  // The squashed check catches a title the reader broke apart ("INVOIC E").
  if (/invoice/i.test(text) || squash(text).includes('invoice')) return 'invoice';
  if (/receipt|cash\s*memo/i.test(text)) return 'receipt';
  if (/\bbill\b|statement/i.test(text)) return 'bill';
  return 'other';
}

const CATEGORY_KEYWORDS = {
  Utilities: ['electricity', 'electric', 'power', 'water', 'gas bill', 'broadband', 'wifi', 'internet', 'bescom', 'mseb', 'tata power', 'adani electricity', 'fiber', 'airtel', 'vodafone', 'bsnl', 'recharge', 'postpaid', 'dth', 'jio'],
  Food: ['restaurant', 'cafe', 'coffee', 'pizza', 'burger', 'swiggy', 'zomato', 'bakery', 'dine', 'dosa', 'biryani', 'thali', 'chai', 'kitchen', 'dhaba'],
  Groceries: ['supermarket', 'grocery', 'groceries', 'dmart', 'bigbasket', 'blinkit', 'zepto', 'kirana', 'provisions', 'vegetable', 'fruits'],
  Fuel: ['petrol', 'diesel', 'fuel', 'hpcl', 'bpcl', 'iocl', 'indian oil', 'shell'],
  Medical: ['pharmacy', 'chemist', 'hospital', 'clinic', 'medical', 'diagnostic', 'apollo', 'medplus', 'pathology', 'dental'],
  Travel: ['flight', 'airline', 'indigo', 'irctc', 'railway', 'uber', 'ola cabs', 'taxi', 'redbus', 'makemytrip', 'hotel', 'ticket'],
  Shopping: ['amazon', 'flipkart', 'myntra', 'electronics', 'mall', 'fashion', 'garments', 'mobile store', 'retail'],
  Business: ['subscription', 'hosting', 'domain', 'software', 'saas', 'vercel', 'github', 'openai', 'design', 'studio', 'consulting', 'agency', 'freelance', 'services pvt'],
  Rent: ['rent', 'lease', 'landlord', 'maintenance charges', 'society'],
  Insurance: ['insurance', 'premium', 'policy', 'lic '],
  Education: ['school', 'college', 'tuition', 'course', 'university', 'fees', 'academy'],
};

function findCategory(vendor, text) {
  const haystack = ` ${vendor} ${text.slice(0, 1500)} `.toLowerCase();
  const vendorText = ` ${vendor} `.toLowerCase();

  let best = null;
  let bestScore = 0;

  for (const [category, words] of Object.entries(CATEGORY_KEYWORDS)) {
    let score = 0;
    for (const w of words) {
      if (haystack.includes(w)) score += 1;
      if (vendorText.includes(w)) score += 2; // the vendor name is the strongest hint
    }
    if (score > bestScore) {
      best = category;
      bestScore = score;
    }
  }

  return best ? { value: best, source: 'guess' } : { value: 'Other', source: null };
}

/**
 * The whole parse. Every field is always present so the confirm form never has
 * to special-case a missing key; `sources` says which values are solid.
 */
function parseReceipt(text, { dayFirst = true } = {}) {
  const lines = cleanLines(text);
  const joined = lines.join('\n');

  const vendor = findVendor(lines, columnSegments(text));
  const docDate = findDocDate(lines, dayFirst);
  const dueDate = findDueDate(lines, docDate.value, dayFirst);
  const amount = findAmount(lines);
  const currency = findCurrency(joined);
  const invoiceNo = findInvoiceNo(lines);
  const category = findCategory(vendor.value, joined);

  return {
    docType: findDocType(joined),
    vendor: vendor.value,
    docDate: docDate.value,
    dueDate: dueDate.value,
    amount: amount.value,
    currency: currency.value,
    invoiceNo: invoiceNo.value,
    gstin: findGstin(joined),
    tax: amount.value ? findTax(lines, amount.value) : null,
    category: category.value,
    sources: {
      vendor: vendor.source,
      docDate: docDate.source,
      dueDate: dueDate.source,
      amount: amount.source,
      currency: currency.source,
      invoiceNo: invoiceNo.source,
      category: category.source,
    },
  };
}

module.exports = {
  parseReceipt,
  parseAmountToken,
  findDates,
  fixOcrDigits,
  addDays,
  isoDate,
  DOC_CATEGORIES,
  DEFAULT_CURRENCY,
};
