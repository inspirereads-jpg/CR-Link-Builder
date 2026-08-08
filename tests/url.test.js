const { normalizeUrl, domainOf, extractUrls } = require('../lib/url');

describe('normalizeUrl', () => {
  test('adds a scheme to bare domains', () => {
    expect(normalizeUrl('example.com/post')).toBe('https://example.com/post');
  });

  test('lowercases the host and drops www', () => {
    expect(normalizeUrl('HTTPS://WWW.Example.COM/Path')).toBe('https://example.com/Path');
  });

  test('preserves path case', () => {
    expect(normalizeUrl('https://github.com/Anthropic/Claude')).toBe(
      'https://github.com/Anthropic/Claude',
    );
  });

  test('strips tracking params but keeps real ones', () => {
    expect(normalizeUrl('https://x.com/a?utm_source=news&id=7&fbclid=xyz')).toBe(
      'https://x.com/a?id=7',
    );
  });

  test('strips YouTube share tracking', () => {
    expect(normalizeUrl('https://youtu.be/abc123?si=Xy9')).toBe('https://youtu.be/abc123');
  });

  test('sorts params so order does not defeat dedupe', () => {
    expect(normalizeUrl('https://a.com/x?b=2&a=1')).toBe(normalizeUrl('https://a.com/x?a=1&b=2'));
  });

  test('drops the fragment', () => {
    expect(normalizeUrl('https://a.com/doc#section-3')).toBe('https://a.com/doc');
  });

  test('removes a trailing slash from a path but not the root', () => {
    expect(normalizeUrl('https://a.com/blog/')).toBe('https://a.com/blog');
    expect(normalizeUrl('https://a.com/')).toBe('https://a.com');
  });

  test('rejects non-urls', () => {
    for (const input of ['', '   ', 'just some text', 'v1.2', 'hello.', null, undefined, 42]) {
      expect(normalizeUrl(input)).toBeNull();
    }
  });

  test('rejects non-http schemes', () => {
    expect(normalizeUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeUrl('ftp://files.example.com')).toBeNull();
  });

  test('two spellings of the same page collapse to one', () => {
    const a = normalizeUrl('https://www.YouTube.com/watch?v=123&utm_medium=share');
    const b = normalizeUrl('youtube.com/watch?v=123');
    expect(a).toBe(b);
  });
});

describe('domainOf', () => {
  test('returns the bare host', () => {
    expect(domainOf('https://www.github.com/a/b')).toBe('github.com');
  });

  test('returns empty for junk', () => {
    expect(domainOf('not a url')).toBe('');
  });
});

describe('extractUrls', () => {
  test('handles a single pasted link', () => {
    expect(extractUrls('https://example.com')).toEqual(['https://example.com']);
  });

  test('splits a bulk paste on newlines', () => {
    const text = `https://a.com
https://b.com/x
c.com/y`;
    expect(extractUrls(text)).toEqual(['https://a.com', 'https://b.com/x', 'https://c.com/y']);
  });

  test('ignores surrounding prose', () => {
    expect(extractUrls('check this out https://a.com it is good')).toEqual(['https://a.com']);
  });

  test('strips wrapping punctuation', () => {
    expect(extractUrls('(https://a.com/x), "https://b.com"')).toEqual([
      'https://a.com/x',
      'https://b.com',
    ]);
  });

  test('dedupes within one paste, keeping order', () => {
    expect(extractUrls('https://a.com\nhttps://www.a.com/\nhttps://b.com')).toEqual([
      'https://a.com',
      'https://b.com',
    ]);
  });

  test('returns empty when there is nothing to save', () => {
    expect(extractUrls('no links here at all')).toEqual([]);
    expect(extractUrls('')).toEqual([]);
    expect(extractUrls(null)).toEqual([]);
  });
});
