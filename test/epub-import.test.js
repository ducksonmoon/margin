import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import { strToU8, zipSync } from 'fflate';
import { JSDOM } from 'jsdom';
import { parseEpub } from '../src/import/epub.js';

before(() => {
  // The importer runs in the browser; jsdom supplies the DOM it relies on.
  const { window } = new JSDOM('');
  globalThis.DOMParser = window.DOMParser;
  globalThis.document = window.document;
});

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function chapter(body, { head = '' } = {}) {
  return `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>Chapter</title>${head}</head>
<body>${body}</body>
</html>`;
}

/**
 * Zips an EPUB. `chapters` are XHTML bodies in reading order, and `files`
 * adds anything else, such as images, by path under OEBPS/.
 */
function makeEpub({
  title = 'A Small Garden',
  author = 'Ada Field',
  chapters = ['<p>Hello.</p>'],
  files = {},
  manifest = '',
  metadata = '',
  prefix = '',
  spine: spineAttributes = '',
} = {}) {
  const tag = name => (prefix ? `${prefix}:${name}` : name);
  const namespace = prefix ? `xmlns:${prefix}="http://www.idpf.org/2007/opf"` : 'xmlns="http://www.idpf.org/2007/opf"';
  const items = chapters.map((_, index) => `<${tag('item')} id="c${index + 1}" href="text/c${index + 1}.xhtml" media-type="application/xhtml+xml"/>`);
  const spine = chapters.map((_, index) => `<${tag('itemref')} idref="c${index + 1}"/>`);
  const opf = `<?xml version="1.0" encoding="utf-8"?>
<${tag('package')} ${namespace} version="3.0">
  <${tag('metadata')} xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>${title}</dc:title>
    <dc:creator>${author}</dc:creator>
    ${metadata}
  </${tag('metadata')}>
  <${tag('manifest')}>${items.join('')}${manifest}</${tag('manifest')}>
  <${tag('spine')} ${spineAttributes}>${spine.join('')}</${tag('spine')}>
</${tag('package')}>`;

  const zip = {
    mimetype: strToU8('application/epub+zip'),
    'META-INF/container.xml': strToU8(`<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`),
    'OEBPS/content.opf': strToU8(opf),
  };
  chapters.forEach((body, index) => {
    zip[`OEBPS/text/c${index + 1}.xhtml`] = strToU8(body.startsWith('<?xml') ? body : chapter(body));
  });
  for (const [path, content] of Object.entries(files)) {
    zip[`OEBPS/${path}`] = typeof content === 'string' ? strToU8(content) : content;
  }
  return zipSync(zip).buffer;
}

const pageOf = body => parseEpub(makeEpub({ chapters: [body] })).pages[0];

describe('book details', () => {
  test('title, author and one page per chapter in spine order', () => {
    const book = parseEpub(makeEpub({ chapters: ['<h1>One</h1>', '<h1>Two</h1>'] }));
    assert.equal(book.title, 'A Small Garden');
    assert.equal(book.author, 'Ada Field');
    assert.deepEqual(book.pages, ['<h1>One</h1>', '<h1>Two</h1>']);
  });

  test('a package with a namespace prefix', () => {
    const book = parseEpub(makeEpub({ prefix: 'opf', chapters: ['<p>Prefixed.</p>'] }));
    assert.equal(book.title, 'A Small Garden');
    assert.deepEqual(book.pages, ['<p>Prefixed.</p>']);
  });

  test('chapters without anything to show are skipped', () => {
    const book = parseEpub(makeEpub({ chapters: ['<div> </div>', '<p>Text.</p>'] }));
    assert.deepEqual(book.pages, ['<p>Text.</p>']);
  });

  test('the base direction a chapter declares on its html or body', () => {
    const rtl = '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" dir="rtl"><body><p>سلام</p></body></html>';
    const body = '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" dir="ltr"><body dir="RTL"><p>שלום</p></body></html>';
    assert.equal(parseEpub(makeEpub({ chapters: ['<p>Cover</p>', rtl] })).direction, 'rtl');
    assert.equal(parseEpub(makeEpub({ chapters: [body] })).direction, 'rtl');
    // The pages themselves are unchanged: the reader applies the direction to the whole book.
    assert.deepEqual(parseEpub(makeEpub({ chapters: [rtl] })).pages, ['<p>سلام</p>']);
  });

  test('the page progression direction when no chapter declares one', () => {
    assert.equal(parseEpub(makeEpub({ spine: 'page-progression-direction="rtl"' })).direction, 'rtl');
    assert.equal(parseEpub(makeEpub({ spine: 'page-progression-direction="default"' })).direction, null);
    assert.equal(parseEpub(makeEpub()).direction, null);
  });

  test('a book without readable chapters is rejected', () => {
    assert.throws(() => parseEpub(makeEpub({ chapters: ['<p> </p>'] })), /No readable EPUB chapters/);
  });

  test('a malformed chapter is read as HTML', () => {
    const book = parseEpub(makeEpub({ chapters: [chapter('<p>Broken<br>markup &nbsp; here</p>')] }));
    assert.match(book.pages[0], /^<p>Broken<br>markup/);
  });
});

describe('images', () => {
  const files = { 'images/rose.png': PNG, 'images/fern.jpg': PNG };

  test('are kept as Blobs that pages refer to by path', () => {
    const book = parseEpub(makeEpub({
      chapters: ['<p>A rose <img src="../images/rose.png" alt="Rose"/> grows.</p>'],
      files,
    }));
    assert.equal(book.pages[0], '<p>A rose <img data-resource="OEBPS/images/rose.png" alt="Rose"> grows.</p>');
    assert.deepEqual(Object.keys(book.resources), ['OEBPS/images/rose.png']);
    assert.equal(book.resources['OEBPS/images/rose.png'].type, 'image/png');
    assert.equal(book.resources['OEBPS/images/rose.png'].size, PNG.length);
  });

  test('the type comes from the manifest, or else the extension', () => {
    const book = parseEpub(makeEpub({
      chapters: ['<p><img src="../images/fern.jpg"/></p>'],
      files,
    }));
    assert.equal(book.resources['OEBPS/images/fern.jpg'].type, 'image/jpeg');
  });

  test('an image alone in its block is marked standalone', () => {
    const page = parseEpub(makeEpub({ chapters: ['<div><img src="../images/rose.png" alt=""/></div>'], files })).pages[0];
    assert.equal(page, '<div><img data-resource="OEBPS/images/rose.png" alt="" class="standalone"></div>');
  });

  test('an image beside a caption is standalone, one inside a sentence or link text is not', () => {
    const book = parseEpub(makeEpub({
      chapters: [`<figure><a href="https://example.com/"><img src="../images/rose.png" alt="Rose"/></a><figcaption>A rose</figcaption></figure>
        <p><a href="https://example.com/">See <img src="../images/fern.jpg" alt="fern"/></a></p>`],
      files,
    }));
    const standalone = [...book.pages[0].matchAll(/<img[^>]*>/g)].map(([tag]) => tag.includes('standalone'));
    assert.deepEqual(standalone, [true, false]);
  });

  test('a pictured first letter is marked as a drop cap', () => {
    const book = parseEpub(makeEpub({
      chapters: [`<p> <span class="dropcap"><img src="../images/rose.png" alt="T"/></span>HE ladies came.</p>
        <p>Then <img src="../images/fern.jpg" alt="A"/> later.</p>
        <p><img src="../images/fern.jpg" alt="Fern"/> leaves.</p>`],
      files,
    }));
    const classes = [...book.pages[0].matchAll(/<img[^>]*?(?:class="(\w+)")?>/g)].map(([, name]) => name ?? '');
    assert.deepEqual(classes, ['initial', '', '']);
  });

  test('an SVG that wraps an image becomes that image', () => {
    const book = parseEpub(makeEpub({
      chapters: [`<div><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 600 800">
        <image width="600" height="800" xlink:href="../images/rose.png"/></svg></div>`],
      files,
    }));
    assert.match(book.pages[0], /<img data-resource="OEBPS\/images\/rose.png"/);
  });

  test('remote, data and missing images are left out', () => {
    const book = parseEpub(makeEpub({
      chapters: ['<p>Text <img src="https://example.com/a.png"/><img src="data:image/png;base64,AAAA"/><img src="../images/missing.png"/></p>'],
    }));
    assert.equal(book.pages[0], '<p>Text </p>');
    assert.deepEqual(book.resources, {});
  });
});

describe('cleaning chapters', () => {
  test('scripts, styles, forms and event handlers are removed', () => {
    const page = pageOf(`<style>p{color:red}</style><script>alert(1)</script>
      <p onclick="alert(2)" class="x" style="color:red">Safe <a href="javascript:alert(3)">text</a></p>
      <form><input value="no"/></form>`);
    assert.equal(page, '<p>Safe <a>text</a></p>');
  });

  test('links to the web open in a new tab', () => {
    assert.equal(
      pageOf('<p><a href="https://example.com/">Site</a></p>'),
      '<p><a href="https://example.com/" target="_blank" rel="noopener noreferrer">Site</a></p>',
    );
  });

  test('a div that only holds text becomes a paragraph', () => {
    assert.equal(pageOf('<div class="para">Just text</div><div><p>Inner</p></div>'), '<p>Just text</p><div><p>Inner</p></div>');
  });

  test('empty paragraphs are dropped but a no-break space counts as content', () => {
    assert.equal(pageOf('<p>One</p><p> </p><p> </p>'), '<p>One</p><p> </p>'.replace(' ', '&nbsp;'));
  });

  test('hidden elements are dropped', () => {
    assert.equal(pageOf('<p>Shown</p><p hidden="hidden">Hidden</p>'), '<p>Shown</p>');
  });

  test('unknown elements keep their content', () => {
    assert.equal(pageOf('<p><font color="red">Old</font> <big>style</big></p>'), '<p>Old style</p>');
  });

  test('whitespace collapses outside pre and is kept inside it', () => {
    assert.equal(pageOf('<p>Many\n    spaces</p><pre>  keep\n    this</pre>'), '<p>Many spaces</p><pre>  keep\n    this</pre>');
  });

  test('tables keep their spans and scroll on their own', () => {
    assert.equal(
      pageOf('<table class="t">\n<tr>\n<th colspan="2" width="90%">Head</th>\n</tr>\n<tr><td>a</td><td rowspan="x">b</td></tr></table>'),
      '<div class="table-scroll"><table><tr><th colspan="2">Head</th></tr><tr><td>a</td><td>b</td></tr></table></div>',
    );
  });

  test('language and direction are kept', () => {
    assert.equal(pageOf('<p xml:lang="fa" dir="RTL">سلام</p>'), '<p lang="fa" dir="rtl">سلام</p>');
  });

  test('ordered lists keep their numbering', () => {
    assert.equal(pageOf('<ol start="3">\n<li>c</li>\n<li>d</li>\n</ol>'), '<ol start="3"><li>c</li><li>d</li></ol>');
  });
});

describe('links within the book', () => {
  test('point to the page and anchor they lead to, and only linked anchors are kept', () => {
    const book = parseEpub(makeEpub({
      chapters: [
        '<p id="intro">See note <a id="ref1" href="c2.xhtml#n1"><sup>1</sup></a>.</p>',
        '<p id="unused">Notes</p><aside id="n1" epub:type="footnote"><p>The note. <a href="c1.xhtml#ref1">Back</a></p></aside>',
      ],
    }));
    assert.equal(book.pages[0], '<p>See note <a data-anchor="ref1" href="#" data-link-page="2" data-link-anchor="n1"><sup>1</sup></a>.</p>');
    assert.equal(book.pages[1], '<p>Notes</p><div data-anchor="n1"><p>The note. <a href="#" data-link-page="1" data-link-anchor="ref1">Back</a></p></div>');
  });

  test('an anchor on an empty element survives as a marker', () => {
    const book = parseEpub(makeEpub({
      chapters: ['<p><a href="c2.xhtml#here">Go</a></p>', '<p>Before</p><a id="here"></a><p>After</p>'],
    }));
    assert.equal(book.pages[1], '<p>Before</p><span data-anchor="here"></span><p>After</p>');
  });

  test('anchors nested in empty elements survive too', () => {
    const book = parseEpub(makeEpub({
      chapters: ['<p><a href="c2.xhtml#page_iv">iv</a></p>', '<p>Before</p><div><span id="outer"><a id="page_iv" title="{iv}"></a></span></div><p>After</p>'],
    }));
    assert.equal(book.pages[1], '<p>Before</p><span data-anchor="page_iv"></span><p>After</p>');
  });

  test('a link to a file that is not a chapter becomes plain text', () => {
    assert.equal(pageOf('<p><a href="../styles/book.css">Style</a></p>'), '<p><a>Style</a></p>');
  });
});

describe('long chapters', () => {
  const paragraph = index => `<p>Paragraph ${index}. ${'The beds were turned in autumn and left under straw. '.repeat(18)}</p>`;
  const section = (number, paragraphs) => `<div class="chapter"><h2 id="s${number}">Section ${number}</h2>${
    Array.from({ length: paragraphs }, (_, index) => paragraph(index)).join('')}</div>`;

  test('a chapter of ordinary length stays one page', () => {
    const book = parseEpub(makeEpub({ chapters: [section(1, 12)] }));
    assert.equal(book.pages.length, 1);
  });

  test('a long chapter is split before its sections, even inside a wrapper', () => {
    const sections = [1, 2, 3, 4, 5].map(number => section(number, 8)).join('');
    const book = parseEpub(makeEpub({ chapters: [`<section id="all">${sections}</section>`] }));
    assert.ok(book.pages.length >= 3, `${book.pages.length} pages`);
    // Every page but the first starts at a section heading, and no text is lost.
    for (const page of book.pages.slice(1)) assert.match(page, /^<div><h2>Section \d<\/h2>/);
    assert.equal(book.pages.join('').match(/<h2>/g).length, 5);
    assert.equal(book.pages.join('').match(/<p>/g).length, 40);
  });

  test('links lead to the page their anchor ended up on', () => {
    const sections = [1, 2, 3, 4, 5].map(number => section(number, 8)).join('');
    const book = parseEpub(makeEpub({ chapters: ['<p><a href="c2.xhtml#s5">Last section</a> <a href="c2.xhtml">Start</a></p>', sections] }));
    const last = book.pages.findIndex(page => page.includes('Section 5')) + 1;
    assert.ok(last > 2);
    assert.match(book.pages[0], new RegExp(`data-link-page="${last}" data-link-anchor="s5">Last section`));
    assert.match(book.pages[0], /data-link-page="2">Start/);
    assert.match(book.pages[last - 1], /<h2 data-anchor="s5">Section 5<\/h2>/);
  });

  test('a single block too long for a page is not cut', () => {
    const book = parseEpub(makeEpub({ chapters: [`<blockquote>${Array.from({ length: 40 }, (_, index) => paragraph(index)).join('')}</blockquote>`] }));
    assert.equal(book.pages.length, 1);
  });
});

describe('covers', () => {
  const files = { 'images/cover.png': PNG, 'images/other.png': PNG };
  const manifestItems = '<item id="cover-img" href="images/cover.png" media-type="image/png" properties="cover-image"/>'
    + '<item id="other" href="images/other.png" media-type="image/png"/>';

  test('declared in the manifest (EPUB 3)', () => {
    const book = parseEpub(makeEpub({ files, manifest: manifestItems, chapters: ['<p>Text</p>'] }));
    assert.equal(book.cover.type, 'image/png');
    assert.equal(book.cover.size, PNG.length);
  });

  test('declared in the metadata (EPUB 2)', () => {
    const book = parseEpub(makeEpub({
      files,
      manifest: '<item id="cover-img" href="images/cover.png" media-type="image/png"/>',
      metadata: '<meta name="cover" content="cover-img"/>',
      chapters: ['<p>Text</p>'],
    }));
    assert.ok(book.cover);
  });

  test('the image on a first page with hardly any text', () => {
    const book = parseEpub(makeEpub({ files, chapters: ['<div><img src="../images/other.png" alt="Cover"/></div>', '<p>Text</p>'] }));
    assert.equal(book.cover, book.resources['OEBPS/images/other.png']);
  });

  test('none when nothing looks like a cover', () => {
    assert.equal(parseEpub(makeEpub()).cover, null);
  });
});
