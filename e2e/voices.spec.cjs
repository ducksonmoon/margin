// Natural voices end to end, with real Piper voices downloaded from Hugging Face.
const { test, chromium, devices } = require('@playwright/test');
const { check, origin, keepVoiceDownloads, DIST } = require('./helpers.cjs');
const fs = require('node:fs');
const path = require('node:path');

/** Robotic device voices only, and none for Persian; records what system speech says and what audio plays. */
const DEVICE = () => {
  window.__spoken = [];
  const voices = [
    { name: 'Zarvox', lang: 'en-US', voiceURI: 'zarvox', localService: true, default: false },
    { name: 'Samantha', lang: 'en-US', voiceURI: 'samantha', localService: true, default: true },
  ];
  class Utterance { constructor(text) { Object.assign(this, { text, lang: '', rate: 1, voice: null }); } }
  const synth = {
    queue: [], current: null, timer: 0,
    getVoices: () => voices,
    speak(utterance) { this.queue.push(utterance); if (!this.current) this.next(); },
    next() {
      const utterance = this.current = this.queue.shift();
      if (!utterance) return;
      window.__spoken.push({ text: utterance.text, voice: utterance.voice?.name ?? null });
      setTimeout(() => utterance.onstart?.({}), 0);
      this.timer = setTimeout(() => { this.current = null; utterance.onend?.({}); this.next(); }, 300);
    },
    cancel() {
      clearTimeout(this.timer);
      const queued = this.queue;
      this.current = null;
      this.queue = [];
      for (const utterance of queued) setTimeout(() => utterance.onerror?.({ error: 'canceled' }), 0);
    },
    addEventListener() {},
  };
  Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
  window.SpeechSynthesisUtterance = Utterance;

  // Every status line the player shows, since a download from the local copy is over in a moment.
  window.__statuses = [];
  document.addEventListener('DOMContentLoaded', () => {
    const line = document.getElementById('playerStatus');
    new MutationObserver(() => { if (!line.hidden && line.textContent && line.textContent !== window.__statuses.at(-1)) window.__statuses.push(line.textContent); })
      .observe(line, { childList: true, characterData: true, subtree: true, attributes: true });
  });

  window.__audio = [];
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    if (!this.__watched) {
      this.__watched = true;
      window.__player = this;
      this.addEventListener('playing', () => {
        if (!this.src.startsWith('blob:')) return;
        const highlight = CSS.highlights.get('reading');
        window.__audio.push({ at: performance.now(), duration: this.duration, text: highlight ? [...highlight].map(r => r.toString()).join('') : null });
      });
    }
    return play.call(this);
  };
};

const status = page => page.evaluate(() => { const s = document.getElementById('playerStatus'); return s.hidden ? '' : s.textContent; });
const audioCount = page => page.evaluate(() => window.__audio.length);
const naturalLabels = page => page.$$eval('#playerVoice optgroup option', options => options.map(o => o.textContent));

let URL, listen, close;

test('natural voices: download, read, remember, and Persian', async ({}, testInfo) => {
  fs.mkdirSync(testInfo.outputDir, { recursive: true });
  const out = name => path.join(testInfo.outputDir, name);
  ({ URL, listen, close } = await origin());
  const server = await listen(DIST);
  const profile = fs.mkdtempSync(out('profile-natural-'));
  const context = await chromium.launchPersistentContext(profile, { viewport: { width: 1200, height: 800 } });
  await keepVoiceDownloads(context);
  await context.addInitScript(DEVICE);
  const modelRequests = [];
  context.on('request', request => { if (/huggingface\.co.*\.onnx$/.test(request.url())) modelRequests.push(request.url()); });
  const page = context.pages()[0];
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto(URL);
  await page.waitForSelector('#paper h1');

  // ---- A robotic device voice reads until a natural voice is chosen ----
  await page.click('#listen');
  await page.waitForFunction(() => window.__spoken.length > 0);
  const firstOption = await page.$eval('#playerVoice option', o => o.textContent);
  check('without a downloaded natural voice, the device voice reads', (await page.evaluate(() => window.__spoken[0].voice)) === 'Samantha' && firstOption === 'Samantha · auto', firstOption);

  await page.selectOption('#playerVoice', 'piper:en_US-kristin-medium');
  await page.waitForFunction(() => window.__statuses.some(s => /^Downloading Kristin · \d+%$/.test(s)));
  check('choosing a natural voice downloads it, showing progress', true, (await page.evaluate(() => window.__statuses)).join(' → '));
  await page.screenshot({ path: out('natural-downloading.png') });
  const spokenBefore = await page.evaluate(() => window.__spoken.length);
  const t0 = Date.now();
  await page.waitForFunction(() => window.__audio.length >= 1, null, { timeout: 120000 });
  const firstAudio = await page.evaluate(() => window.__audio[0]);
  check('then it reads with the natural voice, highlighting the sentence it plays', firstAudio.text?.length > 0 && firstAudio.duration > 0.5, `${Date.now() - t0}ms; ${JSON.stringify(firstAudio)}`);
  check('the device voice stops when the natural voice takes over', (await page.evaluate(() => window.__spoken.length)) === spokenBefore);
  check('once downloaded, the voice is listed without its size and the status line goes', (await naturalLabels(page))[0] === 'Kristin · US' && (await status(page)) === '', JSON.stringify(await naturalLabels(page)));

  await page.waitForFunction(() => window.__audio.length >= 3, null, { timeout: 60000 });
  const played = await page.evaluate(() => window.__audio.map(a => a.text));
  const gaps = await page.evaluate(() => window.__audio.slice(1).map((a, i) => Math.round(a.at - window.__audio[i].at - window.__audio[i].duration * 1000)));
  check('sentences follow one another, each highlighted as it plays', new Set(played).size === played.length && played.every(Boolean), JSON.stringify(played));
  check('the next sentence is ready when one ends (no waiting)', gaps.every(gap => gap < 250), `gaps after each sentence: ${gaps.join(', ')} ms`);

  // Pause and resume replay at once, from the kept audio
  await page.click('#playerToggle');
  const pausedText = await page.evaluate(() => { const h = CSS.highlights.get('reading'); return [...h].map(r => r.toString()).join(''); });
  const pausedCount = await audioCount(page);
  await page.waitForTimeout(500);
  check('pause stops the audio', await page.evaluate(() => window.__player.paused) && (await audioCount(page)) === pausedCount);
  const resumeAt = Date.now();
  await page.click('#playerToggle');
  await page.waitForFunction(n => window.__audio.length > n, pausedCount);
  const resumed = await page.evaluate(() => window.__audio.at(-1).text);
  check('resume replays the paused sentence at once', resumed === pausedText && Date.now() - resumeAt < 1000, `${Date.now() - resumeAt}ms`);

  // A faster speed makes shorter audio
  const normal = await page.evaluate(() => window.__audio.at(-1));
  await page.selectOption('#playerRate', '1.6');
  await page.waitForFunction(n => window.__audio.length > n, await audioCount(page), { timeout: 30000 });
  const fast = await page.evaluate(() => window.__audio.at(-1));
  check('a faster speed is spoken faster', fast.text === normal.text && fast.duration < normal.duration * 0.8, `${normal.duration.toFixed(2)}s → ${fast.duration.toFixed(2)}s`);
  await page.selectOption('#playerRate', '1');

  // The media session shows the book
  const media = await page.evaluate(() => ({ title: navigator.mediaSession.metadata?.title, state: navigator.mediaSession.playbackState }));
  check('the lock screen and headphone controls show the book', media.title === 'The craft of readable code' && media.state === 'playing', JSON.stringify(media));

  // ---- After a reload: remembered, loaded from the browser, not downloaded again ----
  await page.click('#playerClose');
  const requestsBefore = modelRequests.length;
  await page.reload();
  await page.waitForSelector('#paper h1, #paper h2');
  await page.click('#listen');
  await page.waitForFunction(() => window.__audio.length >= 1, null, { timeout: 60000 });
  const reloadStatuses = await page.evaluate(() => window.__statuses);
  check('the chosen natural voice is remembered and loads from the browser', reloadStatuses.includes('Loading Kristin…') && !reloadStatuses.some(s => s.startsWith('Downloading')) && (await page.evaluate(() => window.__spoken.length)) === 0, reloadStatuses.join(' → '));
  check('it is not downloaded a second time', modelRequests.length === requestsBefore, `${modelRequests.length - requestsBefore} model requests`);

  // ---- The automatic choice prefers a downloaded natural voice over a robotic one ----
  await page.selectOption('#playerVoice', '');
  const best = await page.$eval('#playerVoice option', o => o.textContent);
  const audioBefore = await audioCount(page);
  await page.waitForFunction(n => window.__audio.length > n, audioBefore, { timeout: 30000 });
  check('without a choice, a downloaded natural voice beats a robotic device voice', best === 'Kristin · auto' && (await page.evaluate(() => window.__spoken.length)) === 0, best);
  await page.click('#playerClose');

  // ---- A Persian book, which no device voice reads ----
  const fixture = out('persian-book.txt');
  fs.writeFileSync(fixture, 'باغ کوچک\n\nامروز هوا خیلی خوب است. من در باغ کتاب می‌خوانم. پرندگان آواز می‌خوانند و باد آرام است.\n');
  await page.setInputFiles('#file', fixture);
  await page.waitForFunction(() => document.querySelector('#paper')?.textContent.includes('پرندگان'));
  await page.click('#listen');
  await page.waitForSelector('#playerStatus:not([hidden])');
  const ask = { status: await status(page), first: await page.$eval('#playerVoice option', o => o.textContent), natural: await naturalLabels(page) };
  check('a Persian book with no device voice asks for a natural voice', ask.status.startsWith('Choose a voice') && ask.first === 'Choose a voice' && JSON.stringify(ask.natural) === JSON.stringify(['Amir (63 MB)', 'Ganji (64 MB)']), JSON.stringify(ask));

  // A failed download says so and leaves the voice to try again
  await context.route(/fa_IR-ganji-medium\.onnx$/, route => route.abort());
  await page.selectOption('#playerVoice', 'piper:fa_IR-ganji-medium');
  await page.waitForFunction(() => document.getElementById('toast').textContent.includes('could not be downloaded'), null, { timeout: 30000 });
  check('a failed download says so and pauses', (await page.textContent('#toast')).startsWith('Ganji could not be downloaded') && (await page.getAttribute('#playerToggle', 'aria-label')) === 'Resume', await page.textContent('#toast'));
  check('the failed voice is still listed with its size, to try again', (await naturalLabels(page))[1] === 'Ganji (64 MB)');
  await context.unroute(/fa_IR-ganji-medium\.onnx$/);

  const persianBefore = await audioCount(page);
  await page.selectOption('#playerVoice', 'piper:fa_IR-amir-medium');
  await page.click('#playerToggle');
  await page.waitForFunction(n => window.__audio.length >= n + 2, persianBefore, { timeout: 120000 });
  const persian = await page.evaluate(n => window.__audio.slice(n).map(a => a.text), persianBefore);
  check('Amir reads the Persian book, sentence by sentence', persian[0] === 'باغ کوچک' && persian[1] === 'امروز هوا خیلی خوب است.', JSON.stringify(persian));
  await page.screenshot({ path: out('natural-persian.png') });
  await page.click('#playerClose');

  // Back in an English book, English keeps its own voice
  await page.click('#libraryToggle');
  await page.click('[data-open="sample"]');
  await page.waitForSelector('#paper h1, #paper h2');
  await page.click('#listen');
  await page.waitForTimeout(300);
  check('each language keeps its own voice', (await page.$eval('#playerVoice option', o => o.textContent)) === 'Kristin · auto');
  await page.click('#playerClose');

  const unexpected = errors.filter(e => !/could not be loaded|failed to load|Failed to fetch|ERR_FAILED|net::/.test(e));
  check('no unexpected console errors', unexpected.length === 0, unexpected.join(' | '));
  await context.close();
  await close(server);
});

/** Records each sentence's audio as it starts playing. */
const WATCH_AUDIO = () => {
  window.__audio = [];
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    if (!this.__watched) {
      this.__watched = true;
      this.addEventListener('playing', () => { if (this.src.startsWith('blob:')) window.__audio.push({ at: performance.now(), duration: this.duration }); });
    }
    return play.call(this);
  };
};

test('natural voices on phones: a voice downloads and reads without waiting between sentences', async ({ browser }, testInfo) => {
  ({ URL, listen, close } = await origin());
  const server = await listen(DIST);
  for (const name of ['iPhone 13', 'Pixel 7']) {
    const context = await browser.newContext({ ...devices[name] });
    await keepVoiceDownloads(context);
    await context.addInitScript(WATCH_AUDIO);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(URL);
    await page.waitForSelector('#paper h1');
    await page.tap('#listen');
    await page.waitForSelector('#playerStatus:not([hidden])');
    await page.selectOption('#playerVoice', 'piper:en_US-kristin-medium');
    await page.waitForFunction(() => window.__audio.length >= 3, null, { timeout: 120000 });
    const gaps = await page.evaluate(() => window.__audio.slice(1).map((a, i) => Math.round(a.at - window.__audio[i].at - window.__audio[i].duration * 1000)));
    check(`${name}: Kristin reads, and each sentence is ready when the last ends`, gaps.length >= 2 && gaps.every(gap => gap < 250), `gaps: ${gaps.join(', ')} ms`);
    const player = await page.$eval('#player', el => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, vw: innerWidth }; });
    check(`${name}: the player fits the screen`, player.left >= 0 && player.right <= player.vw, JSON.stringify(player));
    check(`${name}: no page errors`, errors.length === 0, errors.join(' | '));
    await page.screenshot({ path: testInfo.outputPath(`${name}-reading.png`) });
    await context.close();
  }
  await close(server);
});
