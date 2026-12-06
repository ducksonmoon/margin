const { test, chromium } = require('@playwright/test');
const { check, origin, DIST, OLD_BUILD, FIXTURES } = require('./helpers.cjs');
const fs = require('node:fs');
const path = require('node:path');
const ids = page => page.evaluate(() => new Promise(resolve => {
  const req = indexedDB.open('margin-library');
  req.onsuccess = () => { const db = req.result, tx = db.transaction(['books', 'files']); const out = {};
    tx.objectStore('books').getAllKeys().onsuccess = e => { out.books = e.target.result; };
    tx.objectStore('files').getAllKeys().onsuccess = e => { out.files = e.target.result; };
    tx.oncomplete = () => { db.close(); resolve(out); }; };
}));
const libraryEntries = page => page.evaluate(() => [...document.querySelectorAll('#library .book')].map(b => ({
  title: b.querySelector('strong').textContent, details: b.querySelector('small').textContent,
  cover: b.querySelector('.cover img')?.naturalWidth ?? 0, removable: !!b.querySelector('.book-remove') })));
async function selectPhrase(page, phrase) {
  await page.evaluate(phrase => {
    const walker = document.createTreeWalker(document.querySelector('#paper'), NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) { const i = walker.currentNode.textContent.indexOf(phrase);
      if (i >= 0) { const r = document.createRange(); r.setStart(walker.currentNode, i); r.setEnd(walker.currentNode, i + phrase.length);
        getSelection().removeAllRanges(); getSelection().addRange(r);
        document.getElementById('paper').dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); return; } }
    throw new Error('phrase not found: ' + phrase);
  }, phrase);
}

async function session(profile, fn) {
  const context = await chromium.launchPersistentContext(profile, { viewport: { width: 1200, height: 800 } });
  const page = context.pages()[0];
  const log = { errors: [], epubs: [] };
  page.on('pageerror', e => log.errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !m.text().includes('429')) log.errors.push('console: ' + m.text()); });
  page.on('request', r => { if (r.url().endsWith('.epub')) log.epubs.push(r.url().split('/').pop()); });
  try { await fn(page, log, context); } finally { await context.close(); }
}

let URL, listen, close;

test('starter books for a new reader and an existing library', async ({}, testInfo) => {
  fs.mkdirSync(testInfo.outputDir, { recursive: true });
  const out = name => path.join(testInfo.outputDir, name);
  ({ URL, listen, close } = await origin());
  let server = await listen(DIST);

  // ---- A new reader ----
  const fresh = fs.mkdtempSync(out('profile-starter-'));
  await session(fresh, async (page, log) => {
    await page.goto(URL); await page.waitForSelector('#paper h1');
    check('first visit opens the sample book', await page.textContent('#bookname') === 'The craft of readable code');
    await page.click('#libraryToggle'); await page.waitForSelector('#libraryPanel:not([hidden])');
    await page.waitForFunction(() => [...document.querySelectorAll('#library .cover img')].every(i => i.complete));
    const entries = await libraryEntries(page);
    check('library lists the sample, then Alice, then Pride and Prejudice', JSON.stringify(entries.map(e => e.title)) === JSON.stringify(['The craft of readable code', "Alice's Adventures in Wonderland", 'Pride and Prejudice']), JSON.stringify(entries.map(e => e.title)));
    check('starter books show cover, author and page count', entries[1].cover === 90 && entries[2].cover === 90 && entries[1].details === 'EPUB · Lewis Carroll · 1 / 15' && entries[2].details === 'EPUB · Jane Austen · 1 / 78', JSON.stringify(entries.slice(1)));
    check('starter books can be removed; the sample cannot', JSON.stringify(entries.map(e => e.removable)) === '[false,true,true]');
    check('no book is downloaded on a first visit', log.epubs.length === 0, log.epubs.join());
    await page.screenshot({ path: out('starter-library.png') });

    await page.click('[data-open="starter-alice"]');
    await page.waitForFunction(() => document.getElementById('toast').textContent.includes('Downloading'));
    check('first opening says the book is downloading', true, await page.textContent('#toast'));
    await page.waitForFunction(() => document.getElementById('bookname').textContent === "Alice's Adventures in Wonderland");
    await page.waitForFunction(() => [...document.querySelectorAll('#paper img')].every(i => i.complete && i.naturalWidth));
    check('Alice opens on its cover, with 15 pages', await page.textContent('#total') === '/ 15' && await page.$eval('#paper img', i => i.naturalWidth) > 0);
    check('Alice was downloaded once', JSON.stringify(log.epubs) === '["alice-in-wonderland.epub"]', JSON.stringify(log.epubs));
    check('Alice is now stored like an added book', (await ids(page)).files.includes('starter-alice'));
    await page.click('#next'); await page.click('#next');
    await page.waitForFunction(() => document.getElementById('pagenum').value === '3' && document.getElementById('paper').textContent.length > 1000);
    const phrase = await page.evaluate(() => { const p = [...document.querySelectorAll('#paper p')].find(p => p.textContent.length > 120); return p.textContent.trim().slice(0, 40); });
    await selectPhrase(page, phrase);
    await page.click('#highlight');
    await page.waitForFunction(() => { const b = document.getElementById('highlight'); return b.textContent.includes('Highlighted') && !b.disabled; });
    await page.screenshot({ path: out('starter-alice.png') });
  });
  await session(fresh, async (page, log) => {
    await page.goto(URL);
    await page.waitForFunction(() => document.getElementById('bookname').textContent === "Alice's Adventures in Wonderland");
    await page.waitForFunction(() => CSS.highlights.get('kept')?.size === 1, null, { timeout: 5000 }).catch(() => {});
    check('Alice reopens from storage on page 3 with its highlight', await page.inputValue('#pagenum') === '3' && await page.evaluate(() => CSS.highlights.get('kept')?.size) === 1);
    check('no download when reopening', log.epubs.length === 0, log.epubs.join());

    await page.click('#libraryToggle');
    const t0 = Date.now();
    await page.click('[data-open="starter-pride"]');
    await page.waitForFunction(() => document.getElementById('bookname').textContent === 'Pride and Prejudice', null, { timeout: 60000 });
    check('Pride and Prejudice downloads and opens with 78 pages', await page.textContent('#total') === '/ 78', `${((Date.now() - t0) / 1000).toFixed(1)}s locally`);
    await page.click('#libraryToggle');
    page.once('dialog', d => d.accept());
    await page.click('[data-remove="starter-pride"]');
    await page.waitForFunction(() => document.querySelectorAll('#library .book').length === 2);
    check('removing it deletes its record and content', !(await ids(page)).books.includes('starter-pride') && !(await ids(page)).files.includes('starter-pride'));
    check('no console errors (new reader)', log.errors.length === 0, log.errors.join(' | '));
  });
  await session(fresh, async page => {
    await page.goto(URL); await page.waitForSelector('#paper');
    await page.waitForFunction(() => document.getElementById('bookname').textContent !== '');
    check('a removed starter book is not added back', !(await ids(page)).books.includes('starter-pride'), JSON.stringify((await ids(page)).books));
  });

  // ---- Offline on first opening ----
  await session(fs.mkdtempSync(out('profile-starter-')), async (page, log, context) => {
    await context.route('**/*.epub', route => route.abort());
    await page.goto(URL); await page.waitForSelector('#paper h1');
    await page.click('#libraryToggle');
    await page.click('[data-open="starter-alice"]');
    await page.waitForFunction(() => document.getElementById('toast').textContent.includes('could not be downloaded'));
    check('a failed download says so and keeps the current book', await page.textContent('#bookname') === 'The craft of readable code');
    await context.unroute('**/*.epub');
    check('the library stays open to try again', await page.isVisible('#libraryPanel'));
    await page.click('[data-open="starter-alice"]');
    await page.waitForFunction(() => document.getElementById('bookname').textContent === "Alice's Adventures in Wonderland");
    check('trying again once online works', await page.textContent('#total') === '/ 15');
    const unexpected = log.errors.filter(e => !e.includes('Failed to fetch') && !e.includes('ERR_FAILED') && !e.includes('TypeError'));
    check('only the expected download error was logged', unexpected.length === 0, log.errors.join(' | '));
  });
  await close(server);

  // ---- An existing library from the original build ----
  const existing = fs.mkdtempSync(out('profile-starter-'));
  server = await listen(OLD_BUILD);
  await session(existing, async page => {
    await page.goto(URL); await page.waitForSelector('#paper h1');
    await page.setInputFiles('#file', path.join(FIXTURES, 'notes.txt'));
    await page.waitForFunction(() => document.getElementById('bookname').textContent === 'notes');
    await page.waitForTimeout(500);
  });
  await close(server);
  server = await listen(DIST);
  await session(existing, async (page, log) => {
    await page.goto(URL);
    await page.waitForFunction(() => document.getElementById('bookname').textContent === 'notes');
    await page.click('#libraryToggle');
    const titles = (await libraryEntries(page)).map(e => e.title);
    check('an existing library keeps its books and gains the starter books', JSON.stringify(titles) === JSON.stringify(['The craft of readable code', "Alice's Adventures in Wonderland", 'Pride and Prejudice', 'notes']), JSON.stringify(titles));
    check('no console errors (existing library)', log.errors.length === 0, log.errors.join(' | '));
  });
  await close(server);
});
