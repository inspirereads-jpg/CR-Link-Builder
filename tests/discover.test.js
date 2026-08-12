const { extractAnchors, filterCandidates, discoverLinks } = require('../lib/discover');

const PAGE = 'https://blog.example.com/best-ai-tools';

describe('extractAnchors', () => {
  test('pulls href and visible text', () => {
    const html = '<a href="/a">First</a><a href="https://b.com/x">Second</a>';
    expect(extractAnchors(html)).toEqual([
      { href: '/a', text: 'First' },
      { href: 'https://b.com/x', text: 'Second' },
    ]);
  });

  test('strips nested markup from the label', () => {
    const html = '<a href="/a"><svg></svg><span>Real <b>Title</b></span></a>';
    expect(extractAnchors(html)[0].text).toBe('Real Title');
  });

  test('handles attributes before and after href', () => {
    const html = '<a class="x" href="/a" target="_blank" rel="noopener">Link Text</a>';
    expect(extractAnchors(html)[0].href).toBe('/a');
  });

  test('decodes entities in the label', () => {
    expect(extractAnchors('<a href="/a">Tips &amp; Tricks</a>')[0].text).toBe('Tips & Tricks');
  });

  test('returns empty for junk input', () => {
    expect(extractAnchors(null)).toEqual([]);
    expect(extractAnchors('<p>no links</p>')).toEqual([]);
  });
});

describe('filterCandidates', () => {
  const run = (anchors) => filterCandidates(anchors, PAGE);

  test('resolves relative hrefs against the page', () => {
    expect(run([{ href: '/guide/tools', text: 'A Guide To Tools' }])[0].url).toBe(
      'https://blog.example.com/guide/tools',
    );
  });

  test('marks external vs same-site', () => {
    const out = run([
      { href: 'https://other.com/post', text: 'External Article' },
      { href: '/internal-post', text: 'Internal Article' },
    ]);
    expect(out.find((c) => c.domain === 'other.com').external).toBe(true);
    expect(out.find((c) => c.domain === 'blog.example.com').external).toBe(false);
  });

  test('drops non-navigable schemes', () => {
    const out = run([
      { href: 'mailto:me@x.com', text: 'Email me' },
      { href: 'javascript:void(0)', text: 'Click this thing' },
      { href: '#section', text: 'Jump to section' },
      { href: 'tel:+1234', text: 'Call us now' },
    ]);
    expect(out).toEqual([]);
  });

  test('drops legal, auth and subscription chrome', () => {
    const out = run([
      { href: '/privacy-policy', text: 'Privacy Policy' },
      { href: '/terms', text: 'Terms of Service' },
      { href: '/login', text: 'Log in to continue' },
      { href: '/careers', text: 'Careers at Example' },
      { href: '/newsletter', text: 'Join the newsletter' },
      { href: '/real-article', text: 'How To Build Things' },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].text).toBe('How To Build Things');
  });

  test('drops social share widgets', () => {
    const out = run([
      { href: 'https://twitter.com/intent/tweet?url=x', text: 'Share on Twitter' },
      { href: 'https://www.facebook.com/sharer/sharer.php?u=x', text: 'Share on Facebook' },
      { href: 'https://linkedin.com/company/example', text: 'Follow us on LinkedIn' },
      { href: 'https://good.com/article', text: 'An Actual Article' },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].domain).toBe('good.com');
  });

  test('drops furniture labels', () => {
    const out = run([
      { href: '/a', text: 'Read more' },
      { href: '/b', text: 'Next' },
      { href: '/c', text: '→' },
      { href: '/d', text: '12' },
      { href: '/e', text: 'Click here' },
      { href: '/f', text: 'A Genuine Headline Here' },
    ]);
    expect(out).toHaveLength(1);
  });

  test('drops bare external homepages but keeps internal roots out too', () => {
    const out = run([
      { href: 'https://sponsor.com/', text: 'Our Sponsor Company' },
      { href: 'https://sponsor.com/blog/post', text: 'Sponsor Blog Post' },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].url).toContain('/blog/post');
  });

  test('drops the page linking to itself', () => {
    const out = run([{ href: PAGE, text: 'This Very Article' }]);
    expect(out).toEqual([]);
  });

  test('dedupes links that differ only by tracking params', () => {
    const out = run([
      { href: 'https://tool.com/x?utm_source=blog', text: 'A Useful Tool' },
      { href: 'https://tool.com/x', text: 'The Same Tool Again' },
    ]);
    expect(out).toHaveLength(1);
  });

  test('keeps document order', () => {
    const out = run([
      { href: 'https://a.com/one', text: 'First Real Article' },
      { href: 'https://b.com/two', text: 'Second Real Article' },
    ]);
    expect(out.map((c) => c.domain)).toEqual(['a.com', 'b.com']);
  });

  test('returns empty when the page url is unusable', () => {
    expect(filterCandidates([{ href: '/a', text: 'Something Here' }], 'not a url')).toEqual([]);
  });

  test('caps output so one huge page cannot flood the UI', () => {
    const many = Array.from({ length: 400 }, (_, i) => ({
      href: `https://site${i}.com/article`,
      text: `Article Number ${i} Title`,
    }));
    expect(run(many).length).toBeLessThanOrEqual(120);
  });
});

describe('discoverLinks', () => {
  test('goes from raw html to filtered candidates', () => {
    const html = `
      <nav><a href="/login">Log in</a><a href="/">Home</a></nav>
      <article>
        <a href="https://tool.com/product">A Really Good Tool</a>
        <a href="/related-post">Another Post Worth Reading</a>
      </article>
      <footer><a href="/privacy">Privacy</a></footer>`;

    const out = discoverLinks(html, PAGE);
    expect(out.map((c) => c.text)).toEqual(['A Really Good Tool', 'Another Post Worth Reading']);
  });
});
