const { extractMetadata, extractText, decodeEntities, headSection } = require('../lib/scrape');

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

describe('extractText', () => {
  test('pulls readable prose out of markup', () => {
    const html = '<body><h1>Title</h1><p>First para.</p><p>Second para.</p></body>';
    expect(extractText(html)).toBe('Title First para. Second para.');
  });

  test('drops scripts and styles rather than indexing their source', () => {
    const html = `<body>
      <script>const secret = "doNotIndexMe";</script>
      <style>.x { color: red }</style>
      <p>Real content.</p>
    </body>`;
    const out = extractText(html);

    expect(out).toContain('Real content.');
    expect(out).not.toContain('doNotIndexMe');
    expect(out).not.toContain('color');
  });

  test('drops chrome that appears on every page', () => {
    const html = `<body>
      <nav>Home About Contact</nav>
      <p>The actual article.</p>
      <footer>Copyright 2026</footer>
    </body>`;
    const out = extractText(html);

    expect(out).toContain('The actual article.');
    expect(out).not.toContain('About');
    expect(out).not.toContain('Copyright');
  });

  test('ignores everything above <body>', () => {
    const html = '<html><head><title>Head Title</title></head><body><p>Body text.</p></body>';
    expect(extractText(html)).toBe('Body text.');
  });

  test('decodes entities', () => {
    expect(extractText('<body><p>Tips &amp; Tricks</p></body>')).toBe('Tips & Tricks');
  });

  test('caps output so search stays a bounded scan', () => {
    const html = `<body><p>${'word '.repeat(20000)}</p></body>`;
    expect(extractText(html).length).toBeLessThanOrEqual(3000);
  });

  test('returns empty for junk input rather than throwing', () => {
    expect(extractText(null)).toBe('');
    expect(extractText('')).toBe('');
    expect(extractText(12)).toBe('');
  });

  test('survives a page with no body tag', () => {
    expect(extractText('<div>Fragment only.</div>')).toBe('Fragment only.');
  });

  describe('readable mode (the reference-bank copy)', () => {
    // Regression: decodeEntities collapses every run of whitespace, newlines
    // included, to a single space. Calling it on the readable path silently
    // flattens an entire article back into one line — the exact bug this
    // suite exists to catch.
    test('keeps a blank line between paragraphs instead of flattening them', () => {
      const html = '<body><p>First paragraph.</p><p>Second paragraph.</p></body>';
      const out = extractText(html, 3000, { readable: true });

      expect(out).toBe('First paragraph.\nSecond paragraph.');
      expect(out).not.toBe(extractText(html)); // default mode stays flattened
    });

    test('default mode is unchanged: still one flattened line', () => {
      const html = '<body><h1>Title</h1><p>First para.</p><p>Second para.</p></body>';
      expect(extractText(html)).toBe('Title First para. Second para.');
    });

    test('collapses runs of blank lines rather than preserving every one', () => {
      const html = '<body><p>One.</p><div></div><div></div><div></div><p>Two.</p></body>';
      const out = extractText(html, 3000, { readable: true });
      expect(out).not.toMatch(/\n{3,}/);
    });

    test('still decodes entities', () => {
      const out = extractText('<body><p>Tips &amp; Tricks</p></body>', 3000, { readable: true });
      expect(out).toBe('Tips & Tricks');
    });

    test('respects its own maxLength independent of the search cap', () => {
      const html = `<body><p>${'word '.repeat(20000)}</p></body>`;
      const out = extractText(html, 20000, { readable: true });
      expect(out.length).toBeGreaterThan(3000);
      expect(out.length).toBeLessThanOrEqual(20000);
    });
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
