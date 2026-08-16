const {
  extractJsonArray,
  coerceCategory,
  coerceZodiac,
  coerceSummary,
  coerceDigest,
  parseCategorization,
} = require('../lib/parse-ai');

describe('extractJsonArray', () => {
  test('parses a bare array', () => {
    expect(extractJsonArray('[{"a":1}]')).toEqual([{ a: 1 }]);
  });

  test('finds the array inside prose', () => {
    expect(extractJsonArray('Sure! Here you go:\n[{"a":1}]\nHope that helps.')).toEqual([{ a: 1 }]);
  });

  test('finds the array inside a code fence', () => {
    expect(extractJsonArray('```json\n[{"a":1}]\n```')).toEqual([{ a: 1 }]);
  });

  test('is not fooled by brackets inside strings', () => {
    const out = extractJsonArray('[{"summary":"an array [like this] in text"}]');
    expect(out).toEqual([{ summary: 'an array [like this] in text' }]);
  });

  test('handles escaped quotes', () => {
    expect(extractJsonArray('[{"summary":"say \\"hi\\" now"}]')).toEqual([
      { summary: 'say "hi" now' },
    ]);
  });

  test('returns null on malformed or missing json', () => {
    expect(extractJsonArray('[{"a":]')).toBeNull();
    expect(extractJsonArray('no json here')).toBeNull();
    expect(extractJsonArray('{"not":"an array"}')).toBeNull();
    expect(extractJsonArray(null)).toBeNull();
  });
});

describe('coerceCategory', () => {
  test('accepts a valid category', () => {
    expect(coerceCategory('Astrology')).toBe('Astrology');
  });

  test('is case and whitespace insensitive', () => {
    expect(coerceCategory('  dev ')).toBe('Dev');
  });

  test('falls back to Other for anything invented', () => {
    expect(coerceCategory('Programming')).toBe('Other');
    expect(coerceCategory('')).toBe('Other');
    expect(coerceCategory(null)).toBe('Other');
    expect(coerceCategory(['Dev'])).toBe('Other');
  });
});

describe('coerceZodiac', () => {
  test('accepts English sign names', () => {
    expect(coerceZodiac(['Scorpio', 'Leo'])).toEqual(['Scorpio', 'Leo']);
  });

  test('maps Sanskrit names to English signs', () => {
    expect(coerceZodiac(['Mesha', 'vrishchika'])).toEqual(['Aries', 'Scorpio']);
  });

  test('maps nakshatras to their ruling sign', () => {
    expect(coerceZodiac(['Ashwini'])).toEqual(['Aries']);
    expect(coerceZodiac(['Revati'])).toEqual(['Pisces']);
  });

  test('dedupes after mapping', () => {
    expect(coerceZodiac(['Aries', 'Mesha', 'Ashwini'])).toEqual(['Aries']);
  });

  test('drops invented signs', () => {
    expect(coerceZodiac(['Ophiuchus', 'Scorpio'])).toEqual(['Scorpio']);
  });

  test('treats all twelve signs as meaning none', () => {
    const all = [
      'Aries', 'Taurus', 'Gemini', 'Cancer', 'Leo', 'Virgo',
      'Libra', 'Scorpio', 'Sagittarius', 'Capricorn', 'Aquarius', 'Pisces',
    ];
    expect(coerceZodiac(all)).toEqual([]);
  });

  test('returns empty for non-arrays', () => {
    expect(coerceZodiac('Scorpio')).toEqual([]);
    expect(coerceZodiac(null)).toEqual([]);
  });
});

describe('coerceSummary', () => {
  test('collapses whitespace', () => {
    expect(coerceSummary('  a   b \n c ')).toBe('a b c');
  });

  test('truncates runaway summaries', () => {
    const out = coerceSummary('x'.repeat(500));
    expect(out.length).toBe(200);
    expect(out.endsWith('…')).toBe(true);
  });

  test('returns empty for non-strings', () => {
    expect(coerceSummary(null)).toBe('');
    expect(coerceSummary(12)).toBe('');
  });
});

describe('coerceDigest', () => {
  test('keeps a normal multi-sentence digest', () => {
    const text = 'It argues X. It shows Y with data. The takeaway is Z.';
    expect(coerceDigest(text)).toBe(text);
  });

  test('collapses whitespace across lines', () => {
    expect(coerceDigest('One.\n\n  Two.')).toBe('One. Two.');
  });

  test('truncates a model that ignored the length instruction', () => {
    const out = coerceDigest('word '.repeat(1000));
    expect(out.length).toBe(900);
    expect(out.endsWith('…')).toBe(true);
  });

  test('returns empty when absent, so a missing digest is simply hidden', () => {
    expect(coerceDigest(undefined)).toBe('');
    expect(coerceDigest(null)).toBe('');
    expect(coerceDigest(42)).toBe('');
  });
});

describe('parseCategorization', () => {
  const ids = ['aaa', 'bbb'];

  test('maps results by id', () => {
    const raw = JSON.stringify([
      { id: 'aaa', category: 'Dev', zodiac: [], summary: 'A repo', digest: 'Longer read.' },
      { id: 'bbb', category: 'Astrology', zodiac: ['Mesha'], summary: 'Aries piece' },
    ]);
    const out = parseCategorization(raw, ids);

    expect(out.get('aaa')).toEqual({
      category: 'Dev',
      zodiac: [],
      summary: 'A repo',
      digest: 'Longer read.',
    });
    expect(out.get('bbb').zodiac).toEqual(['Aries']);
  });

  test('a missing digest is empty, not undefined', () => {
    const raw = JSON.stringify([{ id: 'aaa', category: 'Dev', zodiac: [], summary: 'x' }]);
    expect(parseCategorization(raw, ids).get('aaa').digest).toBe('');
  });

  test('matches on id, not array position', () => {
    const raw = JSON.stringify([
      { id: 'bbb', category: 'Video', zodiac: [], summary: 'second' },
      { id: 'aaa', category: 'Dev', zodiac: [], summary: 'first' },
    ]);
    const out = parseCategorization(raw, ids);

    expect(out.get('aaa').summary).toBe('first');
    expect(out.get('bbb').summary).toBe('second');
  });

  test('omits ids that were never asked about', () => {
    const raw = JSON.stringify([{ id: 'zzz', category: 'Dev', zodiac: [], summary: 'x' }]);
    expect(parseCategorization(raw, ids).size).toBe(0);
  });

  test('omits links the model skipped, rather than guessing', () => {
    const raw = JSON.stringify([{ id: 'aaa', category: 'Dev', zodiac: [], summary: 'x' }]);
    const out = parseCategorization(raw, ids);

    expect(out.has('aaa')).toBe(true);
    expect(out.has('bbb')).toBe(false);
  });

  test('keeps the first entry when an id is repeated', () => {
    const raw = JSON.stringify([
      { id: 'aaa', category: 'Dev', zodiac: [], summary: 'first' },
      { id: 'aaa', category: 'Video', zodiac: [], summary: 'duplicate' },
    ]);
    expect(parseCategorization(raw, ids).get('aaa').summary).toBe('first');
  });

  test('returns empty on unparseable output instead of throwing', () => {
    expect(parseCategorization('the model rambled', ids).size).toBe(0);
    expect(parseCategorization('', ids).size).toBe(0);
  });

  test('sanitizes garbage inside otherwise valid json', () => {
    const raw = JSON.stringify([
      { id: 'aaa', category: 'Wizardry', zodiac: 'Scorpio', summary: null },
    ]);
    expect(parseCategorization(raw, ids).get('aaa')).toEqual({
      category: 'Other',
      zodiac: [],
      summary: '',
      digest: '',
    });
  });
});
