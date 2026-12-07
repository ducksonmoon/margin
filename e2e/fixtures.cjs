/**
 * The files the browser tests import, made fresh for each run: a PDF, a
 * plain text file with Windows line endings, Markdown, and EPUBs (a small
 * one, an illustrated one with a cover, figures, a table and footnotes, and
 * a plain one the original build could import).
 */

const fs = require('node:fs');
const path = require('node:path');
const { zipSync, strToU8 } = require('fflate');

const lorem = n => Array.from({ length: n }, (_, i) => `<p>Paragraph ${i + 1}. The beds were turned in autumn and left under straw until the frost broke, when the first shoots came through the dark soil like small green questions.</p>`).join('\n');
const xhtml = (body, title = 'Chapter') => `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="en">
<head><title>${title}</title><link rel="stylesheet" href="../styles/book.css" type="text/css"/><style>p { text-indent: 1em; }</style></head>
<body>${body}</body></html>`;

async function pngs(browser) {
  const page = await browser.newPage();
  const draw = (w, h, a, b, label) => page.evaluate(([w, h, a, b, label]) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d'); const grad = g.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, a); grad.addColorStop(1, b); g.fillStyle = grad; g.fillRect(0, 0, w, h);
    g.fillStyle = '#fff'; g.font = `bold ${Math.round(w / 9)}px Georgia`; g.textAlign = 'center'; g.fillText(label, w / 2, h / 2);
    return c.toDataURL('image/png').split(',')[1];
  }, [w, h, a, b, label]).then(b64 => new Uint8Array(Buffer.from(b64, 'base64')));
  const result = { cover: await draw(600, 900, '#2f6b4f', '#c9a227', 'Garden'), plate: await draw(1200, 700, '#7a4f2f', '#a3c9aa', 'Plate I'), icon: await draw(40, 40, '#a33', '#a33', '') };
  await page.close();
  return result;
}

function richEpub(images) {
  const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="id">urn:uuid:1</dc:identifier>
    <dc:title>An Illustrated Garden</dc:title>
    <dc:creator>Ada Field</dc:creator>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="cover" href="text/cover.xhtml" media-type="application/xhtml+xml" properties="svg"/>
    <item id="c1" href="text/c1.xhtml" media-type="application/xhtml+xml"/>
    <item id="c2" href="text/c2.xhtml" media-type="application/xhtml+xml"/>
    <item id="cover-image" href="images/cover.png" media-type="image/png" properties="cover-image"/>
    <item id="plate" href="images/plate%201.png" media-type="image/png"/>
    <item id="icon" href="images/icon.png" media-type="image/png"/>
    <item id="css" href="styles/book.css" media-type="text/css"/>
    <item id="font" href="fonts/serif.woff2" media-type="font/woff2"/>
  </manifest>
  <spine>
    <itemref idref="cover"/>
    <itemref idref="nav"/>
    <itemref idref="c1"/>
    <itemref idref="c2"/>
  </spine>
</package>`;
  const files = {
    mimetype: strToU8('application/epub+zip'),
    'META-INF/container.xml': strToU8('<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
    'OEBPS/content.opf': strToU8(opf),
    'OEBPS/nav.xhtml': strToU8(xhtml(`
      <nav epub:type="toc" id="toc"><h2>Contents</h2><ol>
        <li><a href="text/c1.xhtml">Seeds</a></li>
        <li><a href="text/c2.xhtml#harvest">Harvest</a></li>
      </ol></nav>
      <nav epub:type="landmarks" hidden=""><ol><li><a href="text/cover.xhtml">Cover</a></li></ol></nav>`, 'Contents').replace('../styles', 'styles')),
    'OEBPS/text/cover.xhtml': strToU8(xhtml(`<div class="cover"><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" version="1.1" viewBox="0 0 600 900" preserveAspectRatio="xMidYMid meet"><image width="600" height="900" xlink:href="../images/cover.png"/></svg></div>`, 'Cover')),
    'OEBPS/text/c1.xhtml': strToU8(xhtml(`
      <section epub:type="chapter">
      <h1 class="chapter-title"><span class="num">I.</span> Seeds</h1>
      <p class="first"><span class="dropcap">E</span>very garden begins with patience<a epub:type="noteref" id="ref1" href="c2.xhtml#note1"><sup>1</sup></a>, and an <img class="inline" src="../images/icon.png" alt="seed"/> inline seed.</p>
      <figure id="fig1"><img src="../images/plate%201.png" alt="A walled garden in spring"/><figcaption>Plate I. The walled garden in spring.</figcaption></figure>
      ${lorem(4)}
      <table class="schedule"><caption>Sowing calendar</caption>
        <thead><tr><th scope="col">Crop</th><th scope="col">Sow</th><th scope="col">Harvest</th></tr></thead>
        <tbody><tr><td>Peas</td><td>March</td><td>June</td></tr><tr><td colspan="2">Beans (all kinds)</td><td>August</td></tr></tbody>
      </table>
      <ul><li>Water in the morning.</li><li>Mulch before the heat.</li></ul>
      <p>Read more at <a href="https://example.com/garden">the garden society</a>. <a href="javascript:alert(1)" onclick="alert(2)">Unsafe link</a>.</p>
      <script>document.title = 'hacked'</script>
      ${lorem(8)}
      </section>`)),
    'OEBPS/text/c2.xhtml': strToU8(xhtml(`
      <section epub:type="chapter">
      <h1 id="harvest">II. Harvest</h1>
      <blockquote><p>What you tend, grows.</p></blockquote>
      ${lorem(14)}
      <section epub:type="footnotes"><h2>Notes</h2>
        <aside epub:type="footnote" id="note1"><p><a href="c1.xhtml#ref1">1.</a> Patience, here, means at least one full season.</p></aside>
      </section>
      ${lorem(2)}
      </section>`)),
    'OEBPS/styles/book.css': strToU8('body { font-family: "Serif"; } .dropcap { float: left; font-size: 3em; }'),
    'OEBPS/fonts/serif.woff2': new Uint8Array(2000),
    'OEBPS/images/cover.png': images.cover,
    'OEBPS/images/plate 1.png': images.plate,
    'OEBPS/images/icon.png': images.icon,
  };
  return zipSync(files);
}

/** A plain EPUB 3 the original build could import (as text only). */
function legacyEpub() {
  return zipSync({
    mimetype: strToU8('application/epub+zip'),
    'META-INF/container.xml': strToU8('<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
    'OEBPS/content.opf': strToU8('<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/" version="3.0"><metadata><dc:title>The Quiet Garden</dc:title></metadata><manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="c2.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>'),
    'OEBPS/c1.xhtml': strToU8(xhtml('<h1>Seeds</h1><p>Every garden begins with patience.</p>')),
    'OEBPS/c2.xhtml': strToU8(xhtml('<h2>Harvest</h2><p>What you tend, grows.</p>')),
  });
}

/** Writes every fixture into `dir`, using `browser` to draw images and print the PDF. */
async function makeFixtures(browser, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const out = dir;
  const page = await browser.newPage();
  const pages = [1, 2, 3].map(n => `<section style="page-break-after:always;font:18px Georgia"><h1>Chapter ${n}</h1><p>This is page ${n} of the test document. Readers highlight meaningful sentences and translate unfamiliar words like serendipity.</p></section>`).join('');
  await page.setContent(`<html><body>${pages}</body></html>`);
  await page.pdf({ path: path.join(out, 'test-book.pdf'), format: 'A5' });
  const persian = [1, 2].map(n => `<section style="page-break-after:always;font-size:18px"><h1>فصل ${n}</h1><p>این صفحهٔ ${n} کتاب است. خواننده جمله‌های مهم را برجسته می‌کند و واژه‌های تازه را ترجمه می‌کند.</p></section>`).join('');
  await page.setContent(`<html lang="fa" dir="rtl"><body>${persian}</body></html>`);
  await page.pdf({ path: path.join(out, 'persian.pdf'), format: 'A5' });
  await page.close();

  fs.writeFileSync(path.join(out, 'notes.txt'), 'Plain text book\r\nsecond line\r\n\r\nA paragraph about patience and practice.\r\n');
  fs.writeFileSync(path.join(out, 'guide.md'), '# Markdown Guide\n\nSome **bold** and *italic* and `code`.\n\n## Section two\n\n> A quoted line\n\n```\nconst x = 1;\n\nconsole.log(x);\n```\n\n- first item\n- second item\n');

  const epub = zipSync({
    'mimetype': strToU8('application/epub+zip'),
    'META-INF/container.xml': strToU8('<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
    'OEBPS/content.opf': strToU8('<?xml version="1.0"?><opf:package xmlns:opf="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/" version="3.0"><opf:metadata><dc:title>The Quiet Garden</dc:title></opf:metadata><opf:manifest><opf:item id="c1" href="text/chapter%201.xhtml" media-type="application/xhtml+xml"/><opf:item id="c2" href="text/c2.xhtml" media-type="application/xhtml+xml"/><opf:item id="img" href="images/cover.png" media-type="image/png"/></opf:manifest><opf:spine><opf:itemref idref="c1"/><opf:itemref idref="c2"/></opf:spine></opf:package>'),
    'OEBPS/text/chapter 1.xhtml': strToU8('<html xmlns="http://www.w3.org/1999/xhtml"><head><style>p{}</style></head><body><nav>Skip me</nav><h1>Seeds</h1><p>Every garden begins with patience.</p><h4>A small note</h4><ul><li><p>Water daily</p></li></ul><p>   </p></body></html>'),
    'OEBPS/text/c2.xhtml': strToU8('<html xmlns="http://www.w3.org/1999/xhtml"><body><h2>Harvest</h2><blockquote><p>What you tend, grows.</p></blockquote></body></html>'),
    'OEBPS/images/cover.png': new Uint8Array(1000),
  });
  fs.writeFileSync(path.join(out, 'garden.epub'), epub);

  fs.writeFileSync(path.join(out, 'illustrated.epub'), richEpub(await pngs(browser)));
  fs.writeFileSync(path.join(out, 'legacy.epub'), legacyEpub());
}

module.exports = { makeFixtures };
