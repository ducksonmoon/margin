const { test, chromium } = require('@playwright/test');
const { check, origin, DIST, OLD_BUILD, FIXTURES } = require('./helpers.cjs');
const fs = require('node:fs');
const path = require('node:path');

async function selectPhrase(page, phrase) {
  await page.evaluate(phrase => {
    const walker = document.createTreeWalker(document.querySelector('#paper'), NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const i = walker.currentNode.textContent.indexOf(phrase);
      if (i >= 0) {
        const r = document.createRange(); r.setStart(walker.currentNode, i); r.setEnd(walker.currentNode, i + phrase.length);
        const s = getSelection(); s.removeAllRanges(); s.addRange(r);
        document.getElementById('paper').dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
        return;
      }
    }
    throw new Error('phrase not found: ' + phrase);
  }, phrase);
}
const highlightCount = page => page.evaluate(() => CSS.highlights.get('kept')?.size ?? 0);
const scrollTop = page => page.evaluate(() => document.getElementById('scroller').scrollTop);
const anchorOffset = (page, anchor) => page.evaluate(anchor => {
  const el = [...document.querySelectorAll('#paper [data-anchor]')].find(e => e.dataset.anchor === anchor);
  if (!el) return null;
  return Math.round(el.getBoundingClientRect().top - document.getElementById('scroller').getBoundingClientRect().top);
}, anchor);
const record = (page, title) => page.evaluate(title => new Promise((resolve, reject) => {
  const req = indexedDB.open('margin-library');
  req.onsuccess = () => {
    const db = req.result, tx = db.transaction(['books', 'files']);
    tx.objectStore('books').getAll().onsuccess = e => {
      const book = e.target.result.find(b => b.title === title);
      if (!book) { resolve(null); return; }
      tx.objectStore('files').get(book.id).onsuccess = f => {
        const c = f.target.result;
        resolve({ ...book, cover: book.cover?.slice(0, 30), contentShape: Array.isArray(c) ? 'array' : Object.keys(c).join(','), resourceTypes: c.resources ? Object.fromEntries(Object.entries(c.resources).map(([k, v]) => [k, `${v.type} ${v.size}`])) : null });
      };
    };
    tx.oncomplete = () => db.close();
  };
  req.onerror = () => reject(req.error);
}), title);

let URL, listen, close;

test('EPUB books: covers, images, tables, links and footnotes', async ({}, testInfo) => {
  fs.mkdirSync(testInfo.outputDir, { recursive: true });
  const out = name => path.join(testInfo.outputDir, name);
  ({ URL, listen, close } = await origin());
  const epubPath = path.join(FIXTURES, 'illustrated.epub');
  const legacyPath = path.join(FIXTURES, 'legacy.epub');

  const userDir = fs.mkdtempSync(out('profile-epub-'));
  const context = await chromium.launchPersistentContext(userDir, { viewport: { width: 1200, height: 800 } });
  const page = context.pages()[0] || await context.newPage();
  const errors = [];
  const external = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !m.text().includes('429')) errors.push('console: ' + m.text()); });
  page.on('request', r => { if (!r.url().startsWith(URL) && !r.url().startsWith('blob:') && !r.url().startsWith('data:')) external.push(r.url()); });
  page.on('dialog', d => { errors.push('dialog: ' + d.message()); d.dismiss(); });

  // ---- Legacy: the old build imports an EPUB as text only ----
  let server = await listen(OLD_BUILD);
  await page.goto(URL);
  await page.waitForSelector('#paper h1');
  await page.setInputFiles('#file', legacyPath);
  await page.waitForFunction(() => document.getElementById('bookname').textContent === 'legacy');
  await selectPhrase(page, 'begins with patience');
  await page.click('#highlight');
  await page.waitForFunction(() => document.getElementById('highlight').textContent.includes('Highlighted'));
  // The old build labels the button before its save finishes.
  await page.waitForTimeout(800);
  await close(server);

  // ---- New build ----
  server = await listen(DIST);
  await page.goto(URL);
  await page.waitForFunction(() => document.getElementById('bookname').textContent === 'legacy');
  await page.waitForFunction(() => document.querySelector('#paper')?.textContent.includes('patience'));
  check('legacy text-only EPUB still opens after the upgrade', true, (await page.innerHTML('#paper')).slice(0, 90));
  await page.waitForFunction(() => CSS.highlights.get('kept')?.size === 1, null, { timeout: 5000 }).catch(() => {});
  check('legacy EPUB highlight still painted', await highlightCount(page) === 1, `painted ${await highlightCount(page)}, stored ${(await record(page, 'legacy')).notes.length}`);
  check('legacy EPUB content is stored as a page array', (await record(page, 'legacy')).contentShape === 'array');
  await page.click('#next');
  await page.waitForFunction(() => document.querySelector('#paper')?.textContent.includes('Harvest'));
  check('legacy EPUB turns pages', true);

  // ---- Import the illustrated EPUB ----
  await page.setInputFiles('#file', epubPath);
  await page.waitForFunction(() => document.getElementById('bookname').textContent === 'An Illustrated Garden');
  check('document title untouched by the book\'s script', await page.title() !== 'hacked');
  check('4 pages: cover, contents and two chapters', await page.textContent('#total') === '/ 4', await page.textContent('#total'));

  const coverPage = await page.evaluate(() => {
    const img = document.querySelector('#paper img');
    return img && { loaded: img.complete && img.naturalWidth, standalone: img.classList.contains('standalone'), src: img.src.slice(0, 5), height: Math.round(img.getBoundingClientRect().height) };
  });
  check('cover page shows the cover image from its SVG wrapper', coverPage?.loaded === 600 && coverPage.standalone && coverPage.src === 'blob:', JSON.stringify(coverPage));
  check('cover fits the window height', coverPage && coverPage.height <= 800 * 0.85 + 1, String(coverPage?.height));
  await page.screenshot({ path: out('epub-cover.png') });

  const stored = await record(page, 'An Illustrated Garden');
  check('book record has author and a JPEG cover thumbnail', stored.author === 'Ada Field' && stored.cover.startsWith('data:image/jpeg'), `${stored.author} ${stored.cover}`);
  check('content stores pages and image Blobs (no fonts or CSS)', stored.contentShape === 'pages,resources' && JSON.stringify(Object.keys(stored.resourceTypes).sort()) === JSON.stringify(['OEBPS/images/cover.png', 'OEBPS/images/icon.png', 'OEBPS/images/plate 1.png']) && Object.values(stored.resourceTypes).every(t => t.startsWith('image/png')), JSON.stringify(stored.resourceTypes));

  // Contents page: links work, hidden landmarks are gone
  await page.click('#next');
  await page.waitForFunction(() => document.querySelector('#paper h2')?.textContent === 'Contents');
  const toc = await page.innerHTML('#paper');
  check('contents page keeps its list of links and drops hidden navs', toc.includes('data-link-page="3"') && toc.includes('data-link-page="4" data-link-anchor="harvest"') && !toc.includes('Cover'), toc);
  await page.click('#paper a:has-text("Harvest")');
  await page.waitForFunction(() => document.getElementById('pagenum').value === '4');
  check('contents link opens chapter II', (await page.textContent('#paper h1')).includes('Harvest'));
  await page.click('#prev');
  await page.waitForFunction(() => document.getElementById('pagenum').value === '3' && [...document.querySelectorAll('#paper img')].length === 2);
  await page.waitForFunction(() => [...document.querySelectorAll('#paper img')].every(i => i.complete && i.naturalWidth > 0), null, { timeout: 5000 }).catch(() => {});

  // Chapter I: formatting, images, table, links
  const ch1 = await page.evaluate(() => {
    const p = document.getElementById('paper');
    const imgs = [...p.querySelectorAll('img')].map(i => ({ alt: i.alt, w: i.naturalWidth, standalone: i.classList.contains('standalone'), rendered: Math.round(i.getBoundingClientRect().width) }));
    const ext = p.querySelector('a[href^="https"]');
    return {
      h1: p.querySelector('h1')?.textContent,
      imgs,
      paperWidth: Math.round(p.getBoundingClientRect().width),
      figcaption: p.querySelector('figure figcaption')?.textContent,
      tableWrapped: !!p.querySelector('.table-scroll > table caption'),
      colspan: p.querySelector('td[colspan="2"]')?.textContent,
      listItems: p.querySelectorAll('ul li').length,
      external: ext && [ext.target, ext.rel],
      unsafe: [...p.querySelectorAll('a')].filter(a => a.textContent === 'Unsafe link').map(a => a.outerHTML),
      noScript: !p.querySelector('script, style, link, [onclick], [class]:not(.standalone):not(.table-scroll)'),
      noteref: p.querySelector('a[data-anchor="ref1"]')?.outerHTML,
    };
  });
  check('chapter heading kept with its number', ch1.h1 === 'I. Seeds', ch1.h1);
  check('all chapter images load', ch1.imgs.length === 2 && ch1.imgs.every(i => i.w > 0), JSON.stringify(ch1.imgs));
  check('inline image stays inline; figure image is standalone', ch1.imgs[0].alt === 'seed' && !ch1.imgs[0].standalone && ch1.imgs[1].standalone, JSON.stringify(ch1.imgs));
  check('wide image fits the page', ch1.imgs[1].rendered <= ch1.paperWidth, `${ch1.imgs[1].rendered} <= ${ch1.paperWidth}`);
  check('figure caption kept', ch1.figcaption === 'Plate I. The walled garden in spring.');
  check('table wrapped with caption and colspan', ch1.tableWrapped && ch1.colspan === 'Beans (all kinds)');
  check('list kept', ch1.listItems === 2);
  check('external link opens in a new tab', ch1.external?.[0] === '_blank' && ch1.external?.[1] === 'noopener noreferrer');
  check('javascript: link made inert', ch1.unsafe.length === 1 && ch1.unsafe[0] === '<a>Unsafe link</a>', JSON.stringify(ch1.unsafe));
  check('no scripts, styles, handlers or publisher classes', ch1.noScript);
  await page.screenshot({ path: out('epub-chapter.png') });

  // Highlight a sentence after the images, scroll down, then reload
  await selectPhrase(page, 'like small green questions');
  await page.click('#highlight');
  await page.waitForFunction(() => { const b = document.getElementById('highlight'); return b.textContent.includes('Highlighted') && !b.disabled; });
  check('highlight on an illustrated page', await highlightCount(page) === 1);
  await page.keyboard.press('Escape');
  await page.evaluate(() => { document.getElementById('scroller').scrollTop = 900; });
  await page.waitForTimeout(700);
  const savedTop = await scrollTop(page);
  await page.reload();
  await page.waitForFunction(() => document.getElementById('bookname').textContent === 'An Illustrated Garden');
  await page.waitForFunction(() => document.querySelectorAll('#paper img').length === 2);
  await page.waitForFunction(() => CSS.highlights.get('kept')?.size === 1, null, { timeout: 5000 }).catch(() => {});
  check('reopens on chapter I after reload', await page.inputValue('#pagenum') === '3');
  check('scroll position restored below the images', Math.abs(await scrollTop(page) - savedTop) < 2, `${await scrollTop(page)} vs ${savedTop}`);
  check('highlight restored after reload', await highlightCount(page) === 1);

  // Footnote: jump to the note on page 4, then back to the reference
  await page.evaluate(() => { document.getElementById('scroller').scrollTop = 0; });
  await page.waitForTimeout(400);
  await page.click('#paper a[data-anchor="ref1"]');
  await page.waitForFunction(() => document.getElementById('pagenum').value === '4');
  await page.waitForTimeout(200);
  const noteOffset = await anchorOffset(page, 'note1');
  const maxTop = await page.evaluate(() => { const s = document.getElementById('scroller'); return s.scrollHeight - s.clientHeight; });
  const atNote = noteOffset !== null && (Math.abs(noteOffset) < 40 || (Math.abs(await scrollTop(page) - maxTop) < 2 && noteOffset > 0 && noteOffset < 700));
  check('footnote reference opens the note\'s page scrolled to the note', atNote && await scrollTop(page) > 500, `offset ${noteOffset}, scrollTop ${await scrollTop(page)} of ${maxTop}`);
  await page.screenshot({ path: out('epub-footnote.png') });
  await page.waitForTimeout(500);
  await page.click('#paper a:has-text("1.")');
  await page.waitForFunction(() => document.getElementById('pagenum').value === '3');
  await page.waitForTimeout(200);
  const refOffset = await anchorOffset(page, 'ref1');
  check('note\'s back link returns to the reference', refOffset !== null && refOffset > -40 && refOffset < 400, `offset ${refOffset}`);
  const savedPage4 = (await record(page, 'An Illustrated Garden')).scroll?.[4];
  check('position at the note was saved for page 4', savedPage4 > 500, String(savedPage4));

  // A contents link opens the chapter at its start; turning pages keeps the reader's place
  await page.evaluate(() => { document.getElementById('scroller').scrollTop = 1200; });
  await page.waitForTimeout(700);
  await page.click('#prev');
  await page.waitForFunction(() => document.querySelector('#paper h2')?.textContent === 'Contents');
  await page.click('#paper a:has-text("Seeds")');
  await page.waitForFunction(() => document.getElementById('pagenum').value === '3' && document.querySelectorAll('#paper img').length === 2);
  await page.waitForTimeout(300);
  check('contents link opens a chapter at its start, not the saved place', await scrollTop(page) === 0, String(await scrollTop(page)));
  await page.waitForTimeout(500);
  await page.click('#next');
  await page.waitForFunction(() => document.getElementById('pagenum').value === '4');
  await page.waitForTimeout(300);
  check('turning pages still restores the saved place', await scrollTop(page) === savedPage4, `${await scrollTop(page)} vs ${savedPage4}`);
  await page.click('#prev');
  await page.waitForFunction(() => document.getElementById('pagenum').value === '3');

  // Zoom and night theme with images
  await page.click('#larger');
  await page.waitForTimeout(400);
  check('zoom re-renders the page with its images', await page.evaluate(() => [...document.querySelectorAll('#paper img')].every(i => i.complete && i.naturalWidth > 0)));
  await page.click('#theme');
  await page.evaluate(() => { document.getElementById('scroller').scrollTop = 0; });
  await page.waitForTimeout(300);
  await page.screenshot({ path: out('epub-night.png') });
  await page.click('#theme');

  // Library shows the cover and author
  await page.click('#libraryToggle');
  await page.waitForSelector('#libraryPanel:not([hidden])');
  const entry = await page.evaluate(() => {
    const books = [...document.querySelectorAll('#library .book')];
    const b = books.find(e => e.textContent.includes('An Illustrated Garden'));
    const img = b?.querySelector('.cover img');
    return b && { details: b.querySelector('small, span:not(.cover)')?.textContent, text: b.textContent, img: img && { w: img.naturalWidth, box: Math.round(img.getBoundingClientRect().width) + 'x' + Math.round(img.getBoundingClientRect().height) } };
  });
  check('library entry shows the cover thumbnail', entry?.img?.w === 90, JSON.stringify(entry?.img));
  check('library entry shows the author', entry?.text.includes('Ada Field'), entry?.text);
  await page.screenshot({ path: out('epub-library.png') });

  check('nothing was fetched from outside the app', external.length === 0, external.join(' '));
  check('no console errors', errors.length === 0, errors.join(' | '));
  await context.close();
  await close(server);
});
