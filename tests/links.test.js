// buildQuery is the only part of lib/links that is pure; the rest is thin
// wrapping over the driver and is covered by actually running the app.
const { buildQuery } = require('../lib/links');

describe('buildQuery', () => {
  test('no filters means no constraints', () => {
    expect(buildQuery({})).toEqual({});
    expect(buildQuery()).toEqual({});
  });

  test('filters by category', () => {
    expect(buildQuery({ category: 'Astrology' })).toEqual({ category: 'Astrology' });
  });

  test('filters by sign', () => {
    expect(buildQuery({ zodiac: 'Scorpio' })).toEqual({ zodiac: 'Scorpio' });
  });

  test('category and sign stack', () => {
    expect(buildQuery({ category: 'Video', zodiac: 'Scorpio' })).toEqual({
      category: 'Video',
      zodiac: 'Scorpio',
    });
  });

  test('rejects values outside the taxonomy', () => {
    expect(buildQuery({ category: 'Nonsense', zodiac: 'Ophiuchus' })).toEqual({});
  });

  test('filters to favorites', () => {
    expect(buildQuery({ favorite: true })).toEqual({ favorite: true });
    expect(buildQuery({ favorite: 'true' })).toEqual({ favorite: true });
  });

  test('filters to read later', () => {
    expect(buildQuery({ readLater: true })).toEqual({ readLater: true });
    expect(buildQuery({ readLater: 'true' })).toEqual({ readLater: true });
  });

  // "Not favorited" is not a view anyone asks for, and adding the constraint
  // would wrongly exclude every link saved before the field existed.
  test('never filters for the absence of a flag', () => {
    expect(buildQuery({ favorite: false, readLater: false })).toEqual({});
    expect(buildQuery({ favorite: 'false' })).toEqual({});
  });

  test('a flag stacks with a search term', () => {
    const filter = buildQuery({ favorite: true, q: 'claude' });
    expect(filter.favorite).toBe(true);
    expect(filter.$or).toBeDefined();
  });

  test('search covers title, summary, url, description, note, excerpt and full text', () => {
    const filter = buildQuery({ q: 'claude' });
    const fields = filter.$or.map((clause) => Object.keys(clause)[0]);

    expect(fields).toEqual(
      expect.arrayContaining([
        'title',
        'summary',
        'url',
        'description',
        'note',
        'excerpt',
        'fullText',
      ]),
    );
    expect(filter.$or[0].title).toBeInstanceOf(RegExp);
  });

  test('the same expression is applied to every searched field', () => {
    const filter = buildQuery({ q: 'nakshatra' });
    for (const clause of filter.$or) {
      expect(Object.values(clause)[0].source).toBe('nakshatra');
    }
  });

  test('search matches partial words, unlike a text index', () => {
    const re = buildQuery({ q: 'clau' }).$or[0].title;
    expect(re.test('Using Claude at work')).toBe(true);
  });

  test('search is case insensitive', () => {
    const re = buildQuery({ q: 'CLAUDE' }).$or[0].title;
    expect(re.test('using claude')).toBe(true);
  });

  test('escapes regex metacharacters so they match literally', () => {
    const re = buildQuery({ q: 'c++' }).$or[0].title;
    expect(re.test('learning c++ today')).toBe(true);
    expect(re.test('ccc')).toBe(false);
  });

  test('blank search adds no constraint', () => {
    expect(buildQuery({ q: '   ' })).toEqual({});
  });

  test('search stacks with the sidebar filters', () => {
    const filter = buildQuery({ category: 'Video', zodiac: 'Leo', q: 'transit' });
    expect(filter.category).toBe('Video');
    expect(filter.zodiac).toBe('Leo');
    expect(filter.$or).toBeDefined();
  });
});
