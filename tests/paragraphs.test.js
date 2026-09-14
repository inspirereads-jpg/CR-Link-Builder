const { splitParagraphs, searchParagraphs, queryWords, highlightTerms } = require('../lib/paragraphs');

describe('splitParagraphs', () => {
  test('splits on newlines', () => {
    const text =
      'This is a real paragraph of decent length.\nAnd so is this second one, comfortably past the floor.';
    expect(splitParagraphs(text)).toHaveLength(2);
  });

  test('drops short fragments — nav crumbs and one-word list items', () => {
    const text = 'About\nNature\nTraits\nThis is an actual sentence worth keeping around here.';
    const out = splitParagraphs(text);
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('actual sentence');
  });

  test('trims each paragraph', () => {
    const out = splitParagraphs('   Padded paragraph with plenty of characters in it.   ');
    expect(out[0]).toBe('Padded paragraph with plenty of characters in it.');
  });

  test('returns empty for junk input', () => {
    expect(splitParagraphs('')).toEqual([]);
    expect(splitParagraphs(null)).toEqual([]);
    expect(splitParagraphs(undefined)).toEqual([]);
  });
});

describe('queryWords', () => {
  test('splits on whitespace and drops single characters', () => {
    expect(queryWords('mars in pisces')).toEqual(['mars', 'in', 'pisces']);
    expect(queryWords('a b cd')).toEqual(['cd']);
  });

  test('empty or non-string input yields no words', () => {
    expect(queryWords('   ')).toEqual([]);
    expect(queryWords(null)).toEqual([]);
  });
});

describe('searchParagraphs', () => {
  const paragraphs = [
    'When Mars moves into Pisces, energy turns inward and dreamlike.',
    'Venus in Scorpio brings intensity to every relationship this month.',
    'Mars in Pisces can feel scattered, but also deeply intuitive and kind.',
    'The Sun in Leo favors bold, visible action over quiet planning.',
  ];

  test('finds every paragraph containing all query words', () => {
    const hits = searchParagraphs(paragraphs, 'mars pisces');
    expect(hits).toHaveLength(2);
    expect(hits.every((h) => /mars/i.test(h.paragraph) && /pisces/i.test(h.paragraph))).toBe(true);
  });

  test('ranks an exact phrase match above a scattered one', () => {
    const hits = searchParagraphs(paragraphs, 'mars in pisces');
    expect(hits[0].paragraph).toBe('Mars in Pisces can feel scattered, but also deeply intuitive and kind.');
    expect(hits[0].exact).toBe(true);
  });

  test('is case insensitive', () => {
    expect(searchParagraphs(paragraphs, 'MARS PISCES')).toHaveLength(2);
  });

  test('requires every word — a partial match does not count', () => {
    const hits = searchParagraphs(paragraphs, 'mars scorpio');
    expect(hits).toEqual([]);
  });

  test('returns nothing for an empty query', () => {
    expect(searchParagraphs(paragraphs, '')).toEqual([]);
    expect(searchParagraphs(paragraphs, '   ')).toEqual([]);
  });

  test('escapes regex metacharacters in the query', () => {
    expect(() => searchParagraphs(paragraphs, 'c++ (test)')).not.toThrow();
  });

  test('handles an empty paragraph list', () => {
    expect(searchParagraphs([], 'mars')).toEqual([]);
  });

  // Regression: caught against real fetched data. The Aquarius page never
  // contains the substring "Aquarius" in its career paragraph — it says
  // "Aquarians have great potential... suited for careers" — so a literal
  // substring match on the sign name found nothing despite the content
  // being exactly what was asked for.
  describe('sign demonyms', () => {
    test('a sign-name query also matches the demonym form', () => {
      const hits = searchParagraphs(
        ['Aquarians have great potential as inventors and are suited for careers in science.'],
        'aquarius career',
      );
      expect(hits).toHaveLength(1);
    });

    test('covers plural and adjective forms across signs', () => {
      const cases = [
        ['Pisces', 'Pisceans are known for their vivid imagination and empathy.'],
        ['Scorpio', 'Scorpios tend to guard their feelings closely.'],
        ['Aries', 'Arians charge ahead before anyone else has decided.'],
        ['Leo', 'Leos rarely shy away from the spotlight.'],
      ];
      for (const [sign, sentence] of cases) {
        expect(searchParagraphs([sentence], sign)).toHaveLength(1);
      }
    });

    test('a non-sign word is not treated as having variants', () => {
      const hits = searchParagraphs(['This paragraph is long enough to qualify for a search.'], 'paragraph');
      expect(hits).toHaveLength(1);
    });

    test('still requires an actual sign match — no false positive on shape alone', () => {
      const hits = searchParagraphs(['Nothing in this sentence names any zodiac sign at all.'], 'aquarius');
      expect(hits).toEqual([]);
    });
  });
});

describe('highlightTerms', () => {
  test('expands a sign name to its demonym forms for highlighting', () => {
    expect(highlightTerms('aquarius')).toEqual(['Aquarius', 'Aquarian', 'Aquarians']);
  });

  test('leaves an ordinary word as itself', () => {
    expect(highlightTerms('career')).toEqual(['career']);
  });

  test('handles a mixed query', () => {
    expect(highlightTerms('aquarius career')).toEqual(['Aquarius', 'Aquarian', 'Aquarians', 'career']);
  });

  test('empty query yields nothing to highlight', () => {
    expect(highlightTerms('')).toEqual([]);
  });
});
