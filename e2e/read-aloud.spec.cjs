const { test, chromium } = require('@playwright/test');
const { check, origin, DIST, FIXTURES } = require('./helpers.cjs');
const fs = require('node:fs');
const path = require('node:path');

/** A scripted speech engine: each utterance "speaks" for __speechMs, and cancel fires late events like Chrome. */
const FAKE_SPEECH = () => {
  window.__spoken = [];
  window.__speechMs = 150;
  window.__cancels = 0;
  const voices = [
    { name: 'Zarvox', lang: 'en-US', voiceURI: 'zarvox', localService: true, default: false },
    { name: 'Samantha', lang: 'en-US', voiceURI: 'samantha', localService: true, default: true },
    { name: 'Microsoft Aria Online (Natural) - English (United States)', lang: 'en-US', voiceURI: 'aria', localService: false, default: false },
    { name: 'Dariush', lang: 'fa-IR', voiceURI: 'dariush', localService: true, default: false },
  ];
  class Utterance {
    constructor(text) { Object.assign(this, { text, lang: '', rate: 1, voice: null }); }
  }
  const synth = {
    queue: [], current: null, timer: 0,
    get speaking() { return Boolean(this.current); },
    getVoices: () => voices,
    speak(utterance) { this.queue.push(utterance); if (!this.current) this.next(); },
    next() {
      const utterance = this.current = this.queue.shift();
      if (!utterance) return;
      window.__spoken.push({ text: utterance.text, rate: utterance.rate, voice: utterance.voice?.name ?? null, lang: utterance.lang });
      setTimeout(() => utterance.onstart?.({}), 0);
      this.timer = setTimeout(() => { this.current = null; utterance.onend?.({}); this.next(); }, window.__speechMs);
    },
    cancel() {
      clearTimeout(this.timer);
      const current = this.current;
      const queued = this.queue;
      this.current = null;
      this.queue = [];
      window.__cancels += 1;
      if (current) setTimeout(() => current.onend?.({}), 0);
      for (const utterance of queued) setTimeout(() => utterance.onerror?.({ error: 'canceled' }), 0);
    },
    pause() {}, resume() {}, addEventListener() {},
  };
  Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
  window.SpeechSynthesisUtterance = Utterance;
};

const NO_SPEECH = () => {
  Object.defineProperty(window, 'speechSynthesis', { value: undefined, configurable: true });
  window.SpeechSynthesisUtterance = undefined;
};

const reading = page => page.evaluate(() => {
  const highlight = CSS.highlights.get('reading');
  return highlight ? [...highlight].map(range => range.toString()).join('') : null;
});
const spoken = page => page.evaluate(() => window.__spoken.map(item => item.text));
const lastSpoken = page => page.evaluate(() => window.__spoken.at(-1));

/** Selects `phrase` in the page, which may run across text nodes, as in a PDF that draws each letter on its own. */
async function selectPhrase(page, phrase) {
  await page.evaluate(phrase => {
    const walker = document.createTreeWalker(document.querySelector('#paper'), NodeFilter.SHOW_TEXT);
    const nodes = [];
    let text = '';
    while (walker.nextNode()) {
      nodes.push({ node: walker.currentNode, start: text.length });
      text += walker.currentNode.textContent;
    }
    const i = text.indexOf(phrase);
    if (i < 0) throw new Error('phrase not found: ' + phrase);
    const at = offset => {
      const { node, start } = nodes.findLast(each => each.start <= offset);
      return [node, offset - start];
    };
    const range = document.createRange();
    range.setStart(...at(i));
    range.setEnd(...at(i + phrase.length - 1));
    range.setEnd(range.endContainer, range.endOffset + 1);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    document.getElementById('paper').dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  }, phrase);
  await page.waitForSelector('#selectionbar:not([hidden])');
}

let URL, listen, close;

test('reading aloud with a scripted speech engine', async ({}, testInfo) => {
  fs.mkdirSync(testInfo.outputDir, { recursive: true });
  const out = name => path.join(testInfo.outputDir, name);
  ({ URL, listen, close } = await origin());
  const server = await listen(DIST);
  const browser = await chromium.launch();

  // ---- A browser without speech synthesis ----
  {
    const context = await browser.newContext();
    await context.addInitScript(NO_SPEECH);
    const page = await context.newPage();
    await page.goto(URL);
    await page.waitForSelector('#paper h1');
    check('without speech synthesis, Listen is still offered: natural voices read', await page.isVisible('#listen'));
    await page.click('#listen');
    await page.waitForSelector('#playerStatus:not([hidden])');
    const ask = await page.evaluate(() => ({
      status: document.getElementById('playerStatus').textContent,
      first: document.querySelector('#playerVoice option').textContent,
      natural: [...document.querySelectorAll('#playerVoice optgroup option')].map(o => o.textContent),
      paused: document.getElementById('playerToggle').getAttribute('aria-label'),
    }));
    check('with no voice for the book, the player asks for a natural voice instead of failing', ask.status.startsWith('Choose a voice') && ask.first === 'Choose a voice' && ask.paused === 'Resume', JSON.stringify(ask));
    check('natural voices are listed with their download size', JSON.stringify(ask.natural) === JSON.stringify(['Kristin · US (64 MB)', 'Norman · US (64 MB)', 'Cori · UK (63 MB)']), JSON.stringify(ask.natural));
    await context.close();
  }
  {
    const context = await browser.newContext();
    await context.addInitScript(NO_SPEECH);
    await context.addInitScript(() => { delete window.WebAssembly; });
    const page = await context.newPage();
    await page.goto(URL);
    await page.waitForSelector('#paper h1');
    check('without speech synthesis or WebAssembly, the Listen buttons are hidden', await page.isHidden('#listen') && await page.$eval('#listenSelection', b => b.hidden));
    await context.close();
  }

  const profile = fs.mkdtempSync(out('profile-listen-'));
  const context = await chromium.launchPersistentContext(profile, { viewport: { width: 1200, height: 800 } });
  await context.addInitScript(FAKE_SPEECH);
  const page = context.pages()[0];
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto(URL);
  await page.waitForSelector('#paper h1');

  // Start from the top of the page
  await page.click('#listen');
  await page.waitForFunction(() => window.__spoken.length > 0);
  const first = await lastSpoken(page);
  check('Listen opens the player and reads from the top of the page', await page.isVisible('#player') && first.text === '01 / THE HUMAN SIDE OF CODE', JSON.stringify(first));
  check('it reads with the most natural voice for the language', first.voice === 'Microsoft Aria Online (Natural) - English (United States)' && first.lang === 'en', `${first.voice} ${first.lang}`);
  check('the Listen button shows it is on', await page.getAttribute('#listen', 'aria-pressed') === 'true');
  await page.waitForFunction(() => window.__spoken.length >= 4);
  await page.waitForTimeout(40);
  const [current, said] = [await reading(page), await spoken(page)];
  check('the highlighted sentence is one being spoken', said.includes(current), `highlight ${JSON.stringify(current)}`);
  check('sentences are queued ahead so speech flows', said.length >= 3 && said[1] === 'Code is a conversation with your future self.', JSON.stringify(said.slice(0, 4)));
  await page.screenshot({ path: out('listen-sample.png') });

  // Pause and resume
  await page.click('#playerToggle');
  const pausedAt = (await spoken(page)).length;
  const pausedSentence = await reading(page);
  await page.waitForTimeout(500);
  check('pause stops speech', (await spoken(page)).length === pausedAt && await page.getAttribute('#playerToggle', 'aria-label') === 'Resume');
  await page.click('#playerToggle');
  await page.waitForFunction(n => window.__spoken.length > n, pausedAt);
  check('resume repeats the sentence it paused on', (await spoken(page))[pausedAt] === pausedSentence, `${JSON.stringify((await spoken(page))[pausedAt])} vs ${JSON.stringify(pausedSentence)}`);

  // Speed and voice
  await page.selectOption('#playerRate', '1.4');
  await page.waitForFunction(() => window.__spoken.at(-1).rate === 1.4);
  check('a new speed applies straight away', true);
  const voiceOptions = await page.$$eval('#playerVoice option', options => options.map(o => o.textContent));
  check('the voice list offers this language\'s voices, best first', voiceOptions[0] === 'Aria Online (Natural) · auto' && voiceOptions.length === 7 && voiceOptions[4] === 'Kristin · US (64 MB)' && !voiceOptions.some(o => o.includes('Dariush')), JSON.stringify(voiceOptions));
  await page.selectOption('#playerVoice', 'samantha');
  await page.waitForFunction(() => window.__spoken.at(-1).voice === 'Samantha');
  check('a chosen voice applies straight away', true);

  // L pauses and resumes
  await page.locator('#paper').focus();
  await page.keyboard.press('l');
  const beforeKey = (await spoken(page)).length;
  await page.waitForTimeout(400);
  check('L pauses', (await spoken(page)).length === beforeKey);
  await page.keyboard.press('l');
  await page.waitForFunction(n => window.__spoken.length > n, beforeKey);
  check('L resumes', true);

  // Turning to the next page on its own
  await page.evaluate(() => { window.__speechMs = 15; });
  await page.waitForFunction(() => document.getElementById('pagenum').value === '2', null, { timeout: 15000 });
  await page.waitForFunction(() => window.__spoken.some(item => item.text === '02 / SMALL, USEFUL BOUNDARIES'));
  check('at the end of a page it turns the page and keeps reading', true);
  await page.evaluate(() => { window.__speechMs = 150; });

  // Settings are remembered
  await page.click('#playerClose');
  const afterClose = (await spoken(page)).length;
  await page.waitForTimeout(400);
  check('stop closes the player, clears the highlight and ends speech', await page.isHidden('#player') && await reading(page) === null && (await spoken(page)).length === afterClose);
  await page.reload();
  await page.waitForSelector('#paper h2, #paper h1');
  await page.click('#listen');
  await page.waitForFunction(() => window.__spoken.length > 0);
  const remembered = await lastSpoken(page);
  check('speed and voice are remembered', remembered.rate === 1.4 && remembered.voice === 'Samantha', JSON.stringify(remembered));
  await page.click('#playerClose');

  // Start from a selection, in a long illustrated chapter, with a footnote marker
  await page.setInputFiles('#file', path.join(FIXTURES, 'illustrated.epub'));
  await page.waitForFunction(() => document.getElementById('bookname').textContent === 'An Illustrated Garden');
  await page.evaluate(() => { const i = document.getElementById('pagenum'); i.value = 3; i.dispatchEvent(new Event('change')); });
  await page.waitForFunction(() => document.querySelectorAll('#paper img').length === 2);
  await selectPhrase(page, 'Every garden begins');
  await page.click('#listenSelection');
  await page.waitForFunction(() => window.__spoken.length > 0 && window.__spoken.at(-1).text.startsWith('Every'));
  const footnoted = (await spoken(page)).find(text => text.startsWith('Every garden'));
  check('Listen in the selection bar reads from the selected sentence', Boolean(footnoted));
  check('footnote numbers are not read', footnoted === 'Every garden begins with patience, and an inline seed.', JSON.stringify(footnoted));
  check('the selection bar closes when reading starts', await page.isHidden('#selectionbar'));
  check('the book\'s language comes from its metadata', (await lastSpoken(page)).lang === 'en');

  // Following the text down the page
  await page.evaluate(() => { window.__speechMs = 20; });
  await page.waitForFunction(() => window.__spoken.some(item => item.text.startsWith('Paragraph 10.')), null, { timeout: 15000 });
  await page.click('#playerToggle');
  await page.waitForTimeout(100);
  const inView = await page.evaluate(() => {
    const [range] = [...CSS.highlights.get('reading')];
    const box = range.getBoundingClientRect();
    const view = document.getElementById('scroller').getBoundingClientRect();
    return { top: Math.round(box.top), bottom: Math.round(box.bottom), viewTop: Math.round(view.top), viewBottom: Math.round(view.bottom), scrollTop: document.getElementById('scroller').scrollTop };
  });
  check('the page scrolls to keep the spoken sentence in view', inView.scrollTop > 500 && inView.top >= inView.viewTop && inView.bottom <= inView.viewBottom, JSON.stringify(inView));
  await page.screenshot({ path: out('listen-epub.png') });
  await page.waitForTimeout(500);
  const savedScroll = await page.evaluate(() => new Promise(resolve => {
    const request = indexedDB.open('margin-library');
    request.onsuccess = () => {
      const tx = request.result.transaction('books');
      tx.objectStore('books').getAll().onsuccess = event => {
        const book = event.target.result.find(b => b.title === 'An Illustrated Garden');
        resolve(book.scroll?.[book.page]);
      };
    };
  }));
  check('reading went on to the next chapter, and the place reached is saved', await page.inputValue('#pagenum') === '4' && savedScroll > 500, `page ${await page.inputValue('#pagenum')}, scroll ${savedScroll}`);

  // Zoom keeps the session; opening another book ends it
  await page.evaluate(() => { window.__speechMs = 150; });
  await page.click('#playerToggle');
  await page.click('#larger');
  await page.waitForTimeout(300);
  check('changing the text size keeps reading and the highlight', await page.isVisible('#player') && (await reading(page))?.length > 0);
  await page.evaluate(() => { window.__speechMs = 5; });
  await page.waitForSelector('#player', { state: 'hidden', timeout: 15000 });
  check('reading stops at the end of the book and says so', (await page.textContent('#toast')).includes('end of the book'), await page.textContent('#toast'));
  await page.evaluate(() => { window.__speechMs = 150; });
  await page.click('#listen');
  await page.waitForSelector('#player');
  await page.click('#libraryToggle');
  await page.click('[data-open="sample"]');
  await page.waitForTimeout(300);
  check('opening another book stops reading', await page.isHidden('#player') && await reading(page) === null && await page.getAttribute('#listen', 'aria-pressed') === 'false');

  // PDF text layer
  await page.setInputFiles('#file', path.join(FIXTURES, 'test-book.pdf'));
  await page.waitForSelector('#paper.pdf .textLayer span');
  await page.evaluate(() => { window.__spoken = []; window.__speechMs = 150; });
  await page.click('#listen');
  await page.waitForFunction(() => window.__spoken.length >= 2);
  const pdfSaid = await spoken(page);
  check('a PDF page is read from its text layer, with words kept apart across lines', pdfSaid[0] === 'Chapter 1 This is page 1 of the test document.' && pdfSaid[1] === 'Readers highlight meaningful sentences and translate unfamiliar words like serendipity.', JSON.stringify(pdfSaid.slice(0, 3)));
  await page.waitForTimeout(40);
  check('the PDF sentence is highlighted', (await reading(page))?.length > 0, JSON.stringify(await reading(page)));
  await page.screenshot({ path: out('listen-pdf.png') });
  await page.click('#playerClose');

  // A Persian PDF that draws its lines backwards: Chrome prints each letter on its own, from left to right
  await page.setInputFiles('#file', path.join(FIXTURES, 'persian.pdf'));
  await page.waitForFunction(() => document.getElementById('bookname').textContent === 'persian');
  await page.waitForSelector('#paper.pdf .textLayer span');
  // The text layer's lines, as selection and highlights see them.
  const layer = await page.evaluate(() => {
    const walker = document.createTreeWalker(document.querySelector('#paper .textLayer'), NodeFilter.SHOW_ALL);
    let text = '';
    while (walker.nextNode()) text += walker.currentNode.nodeName === 'BR' ? '\n' : walker.currentNode.nodeType === Node.TEXT_NODE ? walker.currentNode.textContent : '';
    return text.split('\n');
  });
  check('a Persian PDF drawn backwards gets its text in reading order', layer[0] === 'فصل 1' && layer[1].startsWith('این صفحهٔ 1 کتاب است. خواننده'), JSON.stringify(layer.slice(0, 3)));
  await page.evaluate(() => { window.__spoken = []; });
  await page.click('#listen');
  await page.waitForFunction(() => window.__spoken.length >= 2);
  const persianSaid = await page.evaluate(() => window.__spoken.slice(0, 2));
  check('and is read aloud in that order, in Persian', persianSaid[0].text === 'فصل 1 این صفحهٔ 1 کتاب است.' && persianSaid[1].text.startsWith('خواننده ') && persianSaid[0].lang === 'fa' && persianSaid[0].voice === 'Dariush', JSON.stringify(persianSaid));
  await page.click('#playerClose');
  await selectPhrase(page, 'کتاب است');
  check('a Persian phrase in it can be selected for highlighting and translation', await page.isVisible('#selectionbar') && await page.evaluate(() => getSelection().toString()) === 'کتاب است');
  await page.keyboard.press('Escape');

  // Phone layout
  await page.setViewportSize({ width: 390, height: 844 });
  await page.click('#listen');
  await page.waitForTimeout(200);
  const fits = await page.evaluate(() => { const box = document.getElementById('player').getBoundingClientRect(); return box.left >= 0 && box.right <= innerWidth; });
  check('the player fits a phone screen', fits);
  await page.screenshot({ path: out('listen-phone.png') });
  await page.click('#playerClose');

  check('no console errors', errors.length === 0, errors.join(' | '));
  await context.close();
  await browser.close();
  await close(server);
});

/** A screen wake lock that records what is held: the browser lets it go when the page is hidden. */
const FAKE_WAKE_LOCK = () => {
  window.__locks = { requested: 0, released: 0, held: [] };
  Object.defineProperty(navigator, 'wakeLock', {
    configurable: true,
    value: {
      async request(type) {
        const sentinel = Object.assign(new EventTarget(), { type, released: false });
        sentinel.release = async () => {
          if (sentinel.released) return;
          sentinel.released = true;
          window.__locks.released += 1;
          window.__locks.held = window.__locks.held.filter(held => held !== sentinel);
          sentinel.dispatchEvent(new Event('release'));
        };
        window.__locks.requested += 1;
        window.__locks.held.push(sentinel);
        return sentinel;
      },
    },
  });
};

test('the screen stays on while reading aloud, and only then', async () => {
  const { URL, listen, close } = await origin();
  const server = await listen(DIST);
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  await context.addInitScript(FAKE_SPEECH);
  await context.addInitScript(FAKE_WAKE_LOCK);
  const page = await context.newPage();
  await page.goto(URL);
  await page.waitForSelector('#paper h1');
  const locks = () => page.evaluate(() => ({ requested: window.__locks.requested, held: window.__locks.held.length }));

  check('nothing keeps the screen on before reading', (await locks()).requested === 0);
  await page.click('#listen');
  await page.waitForFunction(() => window.__spoken.length > 0);
  await page.waitForFunction(() => window.__locks.held.length === 1);
  check('reading aloud keeps the screen on', (await locks()).held === 1);
  await page.click('#playerToggle');
  await page.waitForFunction(() => window.__locks.held.length === 0);
  check('pausing lets the screen lock again', (await locks()).held === 0);
  await page.click('#playerToggle');
  await page.waitForFunction(() => window.__locks.held.length === 1);
  check('resuming keeps it on again', JSON.stringify(await locks()) === '{"requested":2,"held":1}', JSON.stringify(await locks()));

  // The browser lets the lock go while the page is hidden; shown again, it is asked for again.
  await page.evaluate(() => {
    window.__locks.held[0].release();
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForFunction(() => window.__locks.held.length === 1);
  check('coming back to the page keeps the screen on again', JSON.stringify(await locks()) === '{"requested":3,"held":1}', JSON.stringify(await locks()));
  await page.click('#playerClose');
  await page.waitForFunction(() => window.__locks.held.length === 0);
  check('closing the player lets the screen lock', (await locks()).held === 0);
  await context.close();
  await browser.close();
  await close(server);
});
