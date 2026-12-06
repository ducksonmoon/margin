/**
 * Keeping the library: a library built in one browser is backed up to a file
 * and restored into a fresh browser, with every book, highlight, saved word
 * and place. Restoring twice adds nothing; other files are refused; the
 * browser is asked to keep the library once there is something in it.
 */
const { test } = require('@playwright/test');
const { unzipSync } = require('fflate');
const fs = require('node:fs');
const path = require('node:path');
const { check, origin, fakeTranslation, DIST, FIXTURES } = require('./helpers.cjs');

async function selectPhrase(page, phrase) {
  await page.evaluate(phrase => {
    const root = document.querySelector('#paper .textLayer') || document.querySelector('#paper');
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const index = walker.currentNode.textContent.indexOf(phrase);
      if (index < 0) continue;
      const range = document.createRange();
      range.setStart(walker.currentNode, index);
      range.setEnd(walker.currentNode, index + phrase.length);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      document.getElementById('paper').dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      return;
    }
    throw new Error(`phrase not found: ${phrase}`);
  }, phrase);
}

const highlightCount = page => page.evaluate(() => CSS.highlights.get('kept')?.size ?? 0);

/** Highlights a phrase on the open page and waits until it is saved and painted. */
async function highlight(page, phrase) {
  const before = await highlightCount(page);
  await selectPhrase(page, phrase);
  await page.click('#highlight');
  await page.waitForFunction(count => CSS.highlights.get('kept')?.size === count, before + 1);
}
const toastSays = (page, text) => page.waitForFunction(text => document.getElementById('toast').textContent.includes(text), text);

async function openFromLibrary(page, title) {
  await page.click('#libraryToggle');
  await page.locator('.book-open', { hasText: title }).click();
  await page.waitForFunction(title => document.getElementById('bookname').textContent === title, title);
}

/** Every book's annotations and place, as stored. */
const library = page => page.evaluate(() => new Promise((resolve, reject) => {
  const request = indexedDB.open('margin-library');
  request.onsuccess = () => {
    const db = request.result;
    const transaction = db.transaction(['books', 'files']);
    const result = {};
    transaction.objectStore('books').getAll().onsuccess = event => {
      result.books = Object.fromEntries(event.target.result.map(book => [book.title, {
        page: book.page,
        notes: book.notes.map(note => note.text).sort(),
        words: book.words.map(word => word.text).sort(),
        scroll: book.scroll ?? {},
      }]));
    };
    transaction.objectStore('files').getAllKeys().onsuccess = event => { result.files = event.target.result.length; };
    transaction.oncomplete = () => { db.close(); resolve(result); };
  };
  request.onerror = () => reject(request.error);
}));

/** Counts calls to navigator.storage.persist; `granted` stands in for the browser's answer, or null for the real one. */
async function watchPersist(context, granted) {
  await context.addInitScript(granted => {
    window.persistCalls = 0;
    const storage = navigator.storage;
    const persist = storage.persist.bind(storage);
    storage.persist = () => {
      window.persistCalls += 1;
      return granted === null ? persist() : Promise.resolve(granted);
    };
    if (granted !== null) storage.persisted = async () => granted && window.persistCalls > 0;
  }, granted);
}

async function newReader(browser, URL, { granted }) {
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true });
  await fakeTranslation(context);
  await watchPersist(context, granted);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(`pageerror: ${error.message}`));
  page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
  page.on('dialog', dialog => { errors.push(`dialog: ${dialog.message()}`); dialog.dismiss(); });
  await page.goto(URL);
  await page.waitForSelector('#paper h1');
  return { context, page, errors };
}

test('a library is backed up in one browser and restored in another', async ({ browser }, testInfo) => {
  fs.mkdirSync(testInfo.outputDir, { recursive: true });
  const { URL, listen, close } = await origin();
  const server = await listen(DIST);

  // ---------------- The first browser builds a library ----------------
  const first = await newReader(browser, URL, { granted: null });
  let page = first.page;
  check('the browser is not asked to keep anything on a first visit', await page.evaluate(() => window.persistCalls) === 0);

  await highlight(page, 'intention and its expression');
  await selectPhrase(page, 'conversation');
  await page.click('#translate');
  await page.waitForSelector('#saveWord:not([hidden]):not([disabled])');
  await page.click('#saveWord');
  await page.waitForFunction(() => document.getElementById('saveWord').textContent.includes('saved'));
  await page.keyboard.press('Escape');
  check('a highlight asks the browser to keep the library', await page.evaluate(() => window.persistCalls) === 1);

  await page.setInputFiles('#file', path.join(FIXTURES, 'illustrated.epub'));
  await page.waitForFunction(() => document.getElementById('bookname').textContent === 'An Illustrated Garden');
  await page.fill('#pagenum', '3');
  await page.press('#pagenum', 'Enter');
  await page.waitForFunction(() => document.querySelector('#paper figure img')?.naturalWidth > 0);
  await highlight(page, 'begins with patience');

  await page.setInputFiles('#file', path.join(FIXTURES, 'test-book.pdf'));
  await page.waitForSelector('#paper.pdf .textLayer span');
  await page.click('#next');
  await page.waitForFunction(() => document.querySelector('#paper .textLayer')?.textContent.includes('page 2'));
  await highlight(page, 'meaningful');
  await page.evaluate(() => { document.getElementById('scroller').scrollTop = 250; });
  await page.waitForTimeout(700);

  await page.setInputFiles('#file', path.join(FIXTURES, 'notes.txt'));
  await page.waitForFunction(() => document.getElementById('paper').textContent.includes('patience'));
  await highlight(page, 'patience and practice');

  await openFromLibrary(page, "Alice's Adventures in Wonderland");
  await page.waitForFunction(() => document.querySelector('#paper img')?.naturalWidth > 0);
  await page.fill('#pagenum', '3');
  await page.press('#pagenum', 'Enter');
  await page.waitForFunction(() => document.getElementById('paper').textContent.includes('Rabbit-Hole'));
  await highlight(page, 'Alice was beginning to get very tired');
  check('the browser is asked once a visit', await page.evaluate(() => window.persistCalls) === 1);

  await page.click('#libraryToggle');
  check('the drawer says the library has not been backed up', (await page.textContent('#storageStatus')).includes('Last backup: never'), await page.textContent('#storageStatus'));
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#backup')]);
  const backupFile = path.join(testInfo.outputDir, download.suggestedFilename());
  await download.saveAs(backupFile);
  check('the backup is named for the day', /^margin-library-\d{4}-\d\d-\d\d\.zip$/.test(download.suggestedFilename()), download.suggestedFilename());
  await page.waitForFunction(() => document.getElementById('storageStatus').textContent.includes('Last backup: today'));
  check('the drawer says the library was backed up today', true);

  const zipped = unzipSync(fs.readFileSync(backupFile));
  const pdfEntry = Object.keys(zipped).find(name => name.endsWith('.pdf'));
  check('the PDF is in the backup as it was added', pdfEntry && Buffer.from(zipped[pdfEntry]).equals(fs.readFileSync(path.join(FIXTURES, 'test-book.pdf'))), Object.keys(zipped).join(', '));
  check('starter books are not copied into the backup', !Object.keys(zipped).some(name => /alice/i.test(name)), Object.keys(zipped).join(', '));
  const built = await library(page);
  await page.screenshot({ path: path.join(testInfo.outputDir, 'backed-up.png') });
  check('no errors in the first browser', first.errors.length === 0, first.errors.join(' | '));
  await first.context.close();

  // ---------------- A fresh browser restores it ----------------
  const second = await newReader(browser, URL, { granted: true });
  page = second.page;
  await page.click('#libraryToggle');
  check('the fresh library starts with three books', await page.textContent('#count') === '3');
  await page.setInputFiles('#restoreFile', backupFile);
  await toastSays(page, 'Restored');
  check('the restore says what it added', await page.textContent('#toast') === 'Restored 3 books, 5 highlights, and 1 saved word.', await page.textContent('#toast'));
  check('the library lists every book', await page.textContent('#count') === '6');
  await page.waitForFunction(() => document.getElementById('storageStatus').textContent.startsWith('Kept in this browser'));
  check('after a restore the browser keeps the library, and the drawer says so', true, await page.textContent('#storageStatus'));
  await page.screenshot({ path: path.join(testInfo.outputDir, 'restored.png') });
  await page.click('#closeLibrary');

  const restored = await library(page);
  for (const [title, book] of Object.entries(built.books)) {
    check(`“${title}” has its highlights, words and place`, JSON.stringify(restored.books[title]) === JSON.stringify(book), `${JSON.stringify(restored.books[title])} vs ${JSON.stringify(book)}`);
  }
  check('the open book shows its restored highlight at once', await highlightCount(page) === 1);

  await openFromLibrary(page, 'An Illustrated Garden');
  await page.waitForFunction(() => document.querySelector('#paper figure img')?.naturalWidth > 0);
  check('the EPUB opens on its page, with its images', await page.inputValue('#pagenum') === '3');
  // Highlights are painted once the images are decoded, which can finish after they report their size.
  await page.waitForFunction(() => CSS.highlights.get('kept')?.size > 0, null, { timeout: 10000 }).catch(() => {});
  check('the EPUB highlight is painted', await highlightCount(page) === 1, `${await highlightCount(page)} highlights`);

  await openFromLibrary(page, 'test-book');
  await page.waitForFunction(() => document.querySelector('#paper .textLayer')?.textContent.includes('page 2'));
  await page.waitForFunction(() => CSS.highlights.get('kept')?.size === 1);
  check('the PDF opens on its page with its highlight', await page.inputValue('#pagenum') === '2');

  await openFromLibrary(page, 'notes');
  await page.waitForFunction(() => CSS.highlights.get('kept')?.size === 1);
  check('the text book has its highlight', true);

  await openFromLibrary(page, "Alice's Adventures in Wonderland");
  await page.waitForFunction(() => document.getElementById('pagenum').value === '3' && CSS.highlights.get('kept')?.size === 1);
  check('a starter book downloads again and shows its highlight', true);

  await page.click('#libraryToggle');
  await page.setInputFiles('#restoreFile', backupFile);
  await toastSays(page, 'already has everything');
  check('restoring again adds nothing', await page.textContent('#count') === '6' && JSON.stringify((await library(page)).books) === JSON.stringify(restored.books));

  await page.setInputFiles('#restoreFile', path.join(FIXTURES, 'notes.txt'));
  await toastSays(page, 'not a Margin library backup');
  check('another file is refused', await page.textContent('#count') === '6');
  check('no errors in the second browser', second.errors.length === 0, second.errors.join(' | '));
  await second.context.close();
  await close(server);
});
