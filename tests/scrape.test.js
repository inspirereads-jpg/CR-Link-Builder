const { extractMetadata, decodeEntities, headSection } = require('../lib/scrape');

describe('decodeEntities', () => {
  test('decodes named entities', () => {
    expect(decodeEntities('Tips &amp; Tricks &quot;now&quot;')).toBe('Tips & Tricks "now"');
  });

  test('decodes numeric entities', () => {
    expect(decodeEntities('caf&#233; &#x2014; open')).toBe('café — open');
  });

  test('collapses whitespace', () => {
    expect(decodeEntities('a\n   b')).toBe('a b');
  });
});

describe('extractMetadata', () => {
  test('reads the plain title and description', () => {
    const html = `
      <html><head>
        <title>My Page</title>
        <meta name="description" content="A short description.">
      </head></html>`;

    expect(extractMetadata(html)).toEqual({
      title: 'My Page',
      description: 'A short description.',
    });
  });

  test('prefers og: tags over the plain title', () => {
    const html = `
      <title>site.com | generic</title>
      <meta property="og:title" content="The Real Headline">
      <meta property="og:description" content="What it is about.">`;

    expect(extractMetadata(html).title).toBe('The Real Headline');
    expect(extractMetadata(html).description).toBe('What it is about.');
  });

  test('handles reversed attribute order', () => {
    const html = '<meta content="Reversed" property="og:title">';
    expect(extractMetadata(html).title).toBe('Reversed');
  });

  test('falls back to twitter: tags', () => {
    const html = '<meta name="twitter:title" content="Tweet Title">';
    expect(extractMetadata(html).title).toBe('Tweet Title');
  });

  test('decodes entities in extracted values', () => {
    const html = '<title>Rock &amp; Roll</title>';
    expect(extractMetadata(html).title).toBe('Rock & Roll');
  });

  test('handles a multi-line title', () => {
    const html = '<title>\n  Spread\n  Across Lines\n</title>';
    expect(extractMetadata(html).title).toBe('Spread Across Lines');
  });

  test('returns empty strings when there is no metadata', () => {
    expect(extractMetadata('<html><body>nothing</body></html>')).toEqual({
      title: '',
      description: '',
    });
  });

  test('survives non-string input', () => {
    expect(extractMetadata(null)).toEqual({ title: '', description: '' });
  });

  // Regression: YouTube puts ~690KB of inline JSON before its og: tags, so a
  // fixed byte cap on the scan silently loses the title on every video link.
  test('finds metadata sitting deep inside a huge head', () => {
    const html = `<html><head><script>${'x'.repeat(800_000)}</script>
      <meta property="og:title" content="Deep Title">
      </head><body>page</body></html>`;

    expect(extractMetadata(html).title).toBe('Deep Title');
  });

  test('ignores og: strings that appear after </head>', () => {
    const html = `<head><title>Real</title></head>
      <body><meta property="og:title" content="Injected"></body>`;

    expect(extractMetadata(html).title).toBe('Real');
  });
});

describe('headSection', () => {
  test('cuts at the closing head tag', () => {
    expect(headSection('<head>keep</head><body>drop</body>')).toBe('<head>keep');
  });

  test('returns the whole document when there is no head tag', () => {
    expect(headSection('<div>no head here</div>')).toBe('<div>no head here</div>');
  });

  test('ignores empty content attributes', () => {
    const html = '<meta property="og:title" content=""><title>Real Title</title>';
    expect(extractMetadata(html).title).toBe('Real Title');
  });
});
