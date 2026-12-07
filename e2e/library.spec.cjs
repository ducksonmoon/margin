const { test, chromium } = require('@playwright/test');
const { check, origin, fakeTranslation, DIST, OLD_BUILD, FIXTURES } = require('./helpers.cjs');
const fs = require('node:fs');
const path = require('node:path');

async function selectPhrase(page, phrase, event = 'mouseup') {
  await page.evaluate(([phrase, event]) => {
    const root = document.querySelector('#paper .textLayer') || document.querySelector('#paper');
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const i = walker.currentNode.textContent.indexOf(phrase);
      if (i >= 0) {
        const r = document.createRange(); r.setStart(walker.currentNode, i); r.setEnd(walker.currentNode, i + phrase.length);
        const s = getSelection(); s.removeAllRanges(); s.addRange(r);
        document.getElementById('paper').dispatchEvent(new MouseEvent(event, { bubbles: true }));
        return;
      }
    }
    throw new Error('phrase not found: ' + phrase);
  }, [phrase, event]);
}
const highlightCount = page => page.evaluate(() => CSS.highlights.get('kept')?.size ?? 0);
const dump = page => page.evaluate(() => new Promise((resolve, reject) => {
  const req = indexedDB.open('margin-library');
  req.onsuccess = () => {
    const db = req.result, stores = [...db.objectStoreNames], tx = db.transaction(stores);
    const result = { version: db.version, stores };
    tx.objectStore('books').getAll().onsuccess = e => { result.books = e.target.result.map(b => ({ id: b.id, kind: b.kind, title: b.title, page: b.page, notes: b.notes.length, words: b.words.length, hasData: 'data' in b, hasPages: 'pages' in b, zoom: b.zoom, scroll: b.scroll, notesDetail: b.notes })); };
    if (stores.includes('files')) tx.objectStore('files').getAllKeys().onsuccess = e => { result.fileKeys = e.target.result; };
    tx.oncomplete = () => { db.close(); resolve(result); };
  };
  req.onerror = () => reject(req.error);
}));

let URL, listen, close;

test('a library made by the original build, PDF, text, EPUB and Markdown books, highlights, translation, the notebook', async ({}, testInfo) => {
  fs.mkdirSync(testInfo.outputDir, { recursive: true });
  const out = name => path.join(testInfo.outputDir, name);
  ({ URL, listen, close } = await origin());
  const userDir = fs.mkdtempSync(out('profile-'));
  const context = await chromium.launchPersistentContext(userDir, { viewport: { width: 1200, height: 800 }, acceptDownloads: true });
  const page = context.pages()[0] || await context.newPage();
  await fakeTranslation(context);
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !m.text().includes('429')) errors.push('console: ' + m.text()); });

  // ---------------- Phase 1: old build creates a v1 library ----------------
  let server = await listen(OLD_BUILD);
  await page.goto(URL);
  await page.waitForSelector('#paper h1');
  await selectPhrase(page, 'Readable code reduces the distance');
  await page.click('#highlight');
  await page.waitForFunction(() => document.getElementById('highlight').textContent.includes('Highlighted'));

  await page.setInputFiles('#file', path.join(FIXTURES, 'test-book.pdf'));
  await page.waitForSelector('#paper.pdf .textLayer span');
  await page.click('#next');
  await page.waitForFunction(() => document.querySelector('#paper .textLayer')?.textContent.includes('page 2'));
  await selectPhrase(page, 'meaningful');
  await page.click('#highlight');
  await page.waitForFunction(() => document.getElementById('highlight').textContent.includes('Highlighted'));
  await page.evaluate(() => { document.getElementById('scroller').scrollTop = 300; });
  await page.waitForTimeout(700);

  await page.setInputFiles('#file', path.join(FIXTURES, 'notes.txt'));
  await page.waitForFunction(() => document.querySelector('#paper')?.textContent.includes('patience'));
  await selectPhrase(page, 'patience and practice');
  await page.click('#highlight');
  await page.waitForFunction(() => document.getElementById('highlight').textContent.includes('Highlighted'));
  const v1 = await dump(page);
  check('old build: v1 database with content inside records', v1.version === 1 && v1.books.length === 3 && v1.books.find(b => b.kind === 'pdf').hasData && v1.books.find(b => b.kind === 'txt').hasPages, JSON.stringify(v1.books.map(b => [b.kind, b.notes, b.hasData, b.hasPages])));
  const pdfId = v1.books.find(b => b.kind === 'pdf').id, txtId = v1.books.find(b => b.kind === 'txt').id;
  await close(server);

  // ---------------- Phase 2: new build opens the same library ----------------
  server = await listen(DIST);
  await page.goto(URL);
  await page.waitForFunction(() => document.querySelector('#paper')?.textContent.includes('patience'));
  check('reopens the last book (text) after upgrade', await page.textContent('#bookname') === 'notes');
  check('text highlight survives the upgrade', await highlightCount(page) === 1);
  const v2 = await dump(page);
  check('database migrated to v2 with a files store', v2.version === 2 && v2.stores.includes('files'), JSON.stringify(v2.stores));
  check('content moved out of book records', v2.books.every(b => !b.hasData && !b.hasPages));
  check('files store holds the PDF and text content (not the sample)', v2.fileKeys.includes(pdfId) && v2.fileKeys.includes(txtId) && !v2.fileKeys.includes('sample'), JSON.stringify(v2.fileKeys));
  check('annotations preserved', v2.books.reduce((n, b) => n + b.notes, 0) === 3);

  await page.click('#libraryToggle');
  await page.waitForSelector('#libraryPanel:not([hidden])');
  const entries = await page.$$eval('#library .book strong', els => els.map(e => e.textContent));
  check('library lists 5 books: sample, the two starter books, then the old books', JSON.stringify(entries) === JSON.stringify(['The craft of readable code', "Alice's Adventures in Wonderland", 'Pride and Prejudice', 'notes', 'test-book']), JSON.stringify(entries));
  check('sample has no remove button; others do', await page.$$eval('#library .book', els => els.map(e => !!e.querySelector('.book-remove')).join()) === 'false,true,true,true,true');
  await page.screenshot({ path: out('after-library.png') });

  await page.click(`[data-open="${pdfId}"]`);
  await page.waitForSelector('#paper.pdf .textLayer span');
  await page.waitForFunction(() => CSS.highlights.get('kept')?.size === 1);
  check('PDF reopens on saved page 2', await page.inputValue('#pagenum') === '2');
  check('PDF highlight restored', await highlightCount(page) === 1);
  check('PDF scroll position restored', Math.abs(await page.evaluate(() => document.getElementById('scroller').scrollTop) - 300) < 2, String(await page.evaluate(() => document.getElementById('scroller').scrollTop)));
  check('library drawer closed after opening a book', await page.isHidden('#libraryPanel'));

  // Translate then highlight, without closing the popup
  await selectPhrase(page, 'serendipity', 'dblclick');
  await page.waitForSelector('#translation:not([hidden])');
  await page.waitForFunction(() => !document.getElementById('translationResult').textContent.includes('Translating'), null, { timeout: 45000 });
  const translationText = await page.textContent('#translationResult');
  check('double-click opens translation popup', translationText.includes('خوش‌اقبالی'), translationText.trim().slice(0, 80));
  await page.click('#popupHighlight');
  await page.waitForFunction(() => { const b = document.getElementById('popupHighlight'); return b.textContent.includes('Highlighted') && !b.disabled; });
  check('highlight from popup keeps popup open', await page.isVisible('#translation'));
  check('second PDF highlight painted', await highlightCount(page) === 2, String(await highlightCount(page)));
  await page.screenshot({ path: out('after-translation.png') });
  await page.click('#popupHighlight');
  await page.waitForFunction(() => { const b = document.getElementById('popupHighlight'); return b.textContent.includes('● Highlight') && !b.disabled; });
  check('clicking Highlighted again removes it', await highlightCount(page) === 1, String(await highlightCount(page)));
  await page.keyboard.press('Escape');
  check('Escape closes the popup', await page.isHidden('#translation'));

  // Zoom is remembered per book
  const widthBefore = await page.evaluate(() => document.querySelector('#paper canvas').getBoundingClientRect().width);
  await page.click('#larger'); await page.waitForTimeout(300);
  await page.click('#larger'); await page.waitForTimeout(500);
  const widthAfter = await page.evaluate(() => document.querySelector('#paper canvas').getBoundingClientRect().width);
  check('A+ enlarges the PDF', widthAfter > widthBefore * 1.15, `${widthBefore} → ${widthAfter}`);
  await page.reload();
  await page.waitForSelector('#paper.pdf .textLayer span');
  const widthReload = await page.evaluate(() => document.querySelector('#paper canvas').getBoundingClientRect().width);
  check('zoom remembered after reload', Math.abs(widthReload - widthAfter) < 2, `${widthReload}`);
  check('zoom persisted as 1.2', (await dump(page)).books.find(b => b.id === pdfId).zoom === 1.2);

  // Keyboard navigation
  await page.locator('#paper').focus();
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => document.getElementById('pagenum').value === '3');
  check('ArrowRight turns the page', true);
  await page.keyboard.press('ArrowLeft');
  await page.waitForFunction(() => document.getElementById('pagenum').value === '2');

  // Notebook: thought, words tab, export
  await page.click('#notesToggle');
  await page.waitForSelector('#notesPanel:not([hidden])');
  check('notebook lists the PDF highlight', (await page.$$('#notes .note')).length === 1);
  await page.fill('#notes textarea', 'A thought in my own words');
  await page.click('#notesTab');
  await page.waitForTimeout(300);
  check('thought saved', (await dump(page)).books.find(b => b.id === pdfId).notesDetail[0].note === 'A thought in my own words');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#export')]);
  const exported = fs.readFileSync(await download.path(), 'utf8');
  check('export named after the book', download.suggestedFilename() === 'test-book-notebook.md', download.suggestedFilename());
  check('export contains highlight and thought', exported.includes('> meaningful') && exported.includes('A thought in my own words'), JSON.stringify(exported.slice(0, 120)));
  await page.screenshot({ path: out('after-notebook.png') });
  await page.keyboard.press('Escape');
  check('Escape closes the drawer', await page.isHidden('#notesPanel'));

  // Remove a book
  await page.click('#libraryToggle');
  page.once('dialog', dialog => dialog.accept());
  await page.click(`[data-remove="${txtId}"]`);
  await page.waitForFunction(() => document.querySelectorAll('#library .book').length === 4);
  const afterRemove = await dump(page);
  check('removed book gone from both stores', !afterRemove.books.some(b => b.id === txtId) && !afterRemove.fileKeys.includes(txtId));
  page.once('dialog', dialog => dialog.dismiss());
  await page.click(`[data-remove="${pdfId}"]`);
  await page.waitForTimeout(200);
  check('dismissing the confirmation keeps the book', (await page.$$('#library .book')).length === 4);

  // Import EPUB
  await page.setInputFiles('#file', path.join(FIXTURES, 'garden.epub'));
  await page.waitForFunction(() => document.getElementById('bookname').textContent === 'The Quiet Garden');
  const epubHtml = await page.innerHTML('#paper');
  check('EPUB title from metadata', true);
  check('EPUB chapter structure (h4 and list kept, no style, no empty paragraph)', epubHtml === '<p>Skip me</p><h1>Seeds</h1><p>Every garden begins with patience.</p><h4>A small note</h4><ul><li><p>Water daily</p></li></ul>', epubHtml);
  check('EPUB has 2 pages', await page.textContent('#total') === '/ 2');

  // Import Markdown
  await page.setInputFiles('#file', path.join(FIXTURES, 'guide.md'));
  await page.waitForFunction(() => document.getElementById('bookname').textContent === 'guide');
  const mdHtml = await page.innerHTML('#paper');
  check('Markdown formatting rendered', mdHtml.includes('<h1>Markdown Guide</h1>') && mdHtml.includes('<strong>bold</strong>') && mdHtml.includes('<pre>const x = 1;\n\nconsole.log(x);</pre>') && mdHtml.includes('<blockquote>A quoted line</blockquote>'), mdHtml);
  await page.screenshot({ path: out('after-markdown.png') });

  // Sample: highlight then translate without reselecting
  await page.click('#libraryToggle');
  await page.click('[data-open="sample"]');
  await page.waitForSelector('#paper h1');
  check('sample highlight from old build still painted', await highlightCount(page) === 1);
  await selectPhrase(page, 'intention and its expression');
  await page.click('#highlight');
  await page.waitForFunction(() => document.getElementById('highlight').textContent.includes('Highlighted'));
  await page.click('#translate');
  await page.waitForSelector('#translation:not([hidden])');
  check('highlight then translate: popup shows the kept state', (await page.textContent('#popupHighlight')).includes('Highlighted'));
  await page.keyboard.press('Escape');

  // Focus mode and theme
  await page.locator('#paper').focus();
  await page.keyboard.press('f');
  check('F enters focus mode', await page.isHidden('header') && await page.isVisible('#exitFocus'));
  await page.keyboard.press('Escape');
  check('Escape leaves focus mode', await page.isVisible('header'));
  await page.click('#theme');
  await page.reload();
  await page.waitForSelector('#paper h1');
  check('night theme remembered', await page.evaluate(() => document.body.classList.contains('night')) && await page.textContent('#theme span') === 'Night');
  await page.screenshot({ path: out('after-night.png') });

  const finalOrder = (await dump(page)).books.length;
  check('final library has 6 books', finalOrder === 6, String(finalOrder));
  check('no console errors', errors.length === 0, errors.join(' | '));
  await context.close();
  await close(server);
});

/**
 * Takes away the JavaScript that Safari 26.2 (December 2025) added and that
 * PDF.js's modern build calls, and what Safari 18 added besides, so the page
 * and the PDF worker run as on an iPhone or Mac with Safari 17.4 to 26.1.
 */
function asOlderSafari() {
  const added = [
    [Map.prototype, 'getOrInsert'], [Map.prototype, 'getOrInsertComputed'],
    [WeakMap.prototype, 'getOrInsert'], [WeakMap.prototype, 'getOrInsertComputed'], [Math, 'sumPrecise'],
    [Promise, 'try'], [URL, 'parse'], [globalThis, 'Float16Array'],
    [Uint8Array, 'fromBase64'], [Uint8Array, 'fromHex'], [Uint8Array.prototype, 'toBase64'],
    [Uint8Array.prototype, 'toHex'], [Uint8Array.prototype, 'setFromBase64'], [Uint8Array.prototype, 'setFromHex'],
  ];
  for (const [owner, name] of added) delete owner[name];
  for (const name of ['map', 'filter', 'take', 'drop', 'flatMap', 'reduce', 'toArray', 'forEach', 'some', 'every', 'find']) {
    if (globalThis.Iterator) delete Iterator.prototype[name];
  }
  globalThis.olderSafari = added.every(([owner, name]) => !(name in owner));
}

test('PDFs open and draw in Safari before 26.2, English and Persian', async () => {
  const { URL: address, listen, close: stop } = await origin();
  const older = `(${asOlderSafari})();`;
  const server = await listen(DIST, (request, response) => {
    const file = request.url.split('?')[0];
    if (file === '/' || file === '/index.html') {
      const html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8').replace('<head>', `<head><script>${older}</script>`);
      response.writeHead(200, { 'content-type': 'text/html' });
      response.end(html);
      return true;
    }
    if (file === '/pdf.worker.min.mjs') {
      response.writeHead(200, { 'content-type': 'text/javascript' });
      response.end(older + fs.readFileSync(path.join(DIST, 'pdf.worker.min.mjs'), 'utf8'));
      return true;
    }
    return false;
  });
  const browser = await chromium.launch();
  // Without the service worker, which would answer with the files unchanged.
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto(address);
  await page.waitForSelector('#paper h1');
  // PDF.js's legacy build then fills them in again, with its own.
  check('older Safari: the newest JavaScript was gone when Margin started', await page.evaluate(() => globalThis.olderSafari === true));

  // Waits until the page shows `text`, or Margin says it could not import or draw the book.
  const shown = text => page.waitForFunction(text => document.querySelector('#paper .textLayer')?.textContent.includes(text)
    || /could not|failed/i.test(document.getElementById('paper').textContent + document.getElementById('toast').textContent), text, { timeout: 15000 });
  const said = () => page.evaluate(() => `${document.getElementById('toast').textContent} ${document.getElementById('paper').textContent.slice(0, 100)}`);

  await page.setInputFiles('#file', path.join(FIXTURES, 'test-book.pdf'));
  await shown('Chapter 1');
  check('older Safari: an English PDF draws its first page, with its text', await page.evaluate(() => Boolean(document.querySelector('#paper canvas')) && document.querySelector('#paper .textLayer')?.textContent.includes('Chapter 1')), await said());
  await page.click('#next');
  await shown('page 2');
  check('older Safari: and the next page', await page.evaluate(() => document.querySelector('#paper .textLayer')?.textContent.includes('page 2')), await said());

  await page.setInputFiles('#file', path.join(FIXTURES, 'persian.pdf'));
  await page.waitForFunction(() => document.getElementById('bookname').textContent === 'persian' || /could not/i.test(document.getElementById('toast').textContent));
  // PDF.js marks each run of Persian text right to left.
  await page.waitForFunction(() => document.querySelector('#paper .textLayer span[dir="rtl"]')
    || /could not|failed/i.test(document.getElementById('paper').textContent + document.getElementById('toast').textContent), null, { timeout: 15000 });
  check('older Safari: a Persian PDF draws its page, with its text right to left', await page.evaluate(() => Boolean(document.querySelector('#paper canvas') && document.querySelector('#paper .textLayer span[dir="rtl"]'))), await said());
  check('older Safari: "Page rendering failed" never shows', !(await page.textContent('#toast')).includes('rendering failed'));
  check('older Safari: no errors', errors.length === 0, errors.join(' | '));
  await context.close();
  await browser.close();
  await stop(server);
});
