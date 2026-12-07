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

/**
 * Records the voice worker's life: each sentence asked for (`speak`), each
 * one it starts making, which page was shown when, the workers created and
 * terminated, the threads each load asked for and got, and toasts.
 */
const WATCH_WORKER = () => {
  window.__speak = [];
  window.__started = [];
  window.__workers = [];
  window.__terminated = 0;
  window.__toasts = [];
  window.__loads = [];
  window.__threads = [];
  const texts = new Map();
  const page = () => Number(document.getElementById('pagenum')?.value);
  const NativeWorker = window.Worker;
  window.Worker = class extends NativeWorker {
    constructor(...args) {
      super(...args);
      if (!String(args[0]).includes('/voice/')) return;
      window.__workers.push(this);
      this.addEventListener('message', ({ data }) => {
        if (data.type === 'started') window.__started.push(texts.get(data.job));
        if (data.type === 'ready') {
          window.__ready = (window.__ready ?? 0) + 1;
          window.__threads.push(data.threads);
        }
      });
    }
    postMessage(message, ...rest) {
      if (!window.__workers.includes(this)) return super.postMessage(message, ...rest);
      if (message?.type === 'load') window.__loads.push(message.threads ?? null);
      if (message?.type === 'speak') {
        texts.set(message.job, message.text);
        window.__speak.push({ text: message.text, page: page() });
      }
      return super.postMessage(message, ...rest);
    }
    terminate() {
      if (window.__workers.includes(this)) window.__terminated += 1;
      return super.terminate();
    }
  };
  // A sentence whose audio will not play, when a test asks for one.
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    if (window.__failNextPlay && this.src.startsWith('blob:')) {
      window.__failNextPlay = false;
      window.__failedPlays = (window.__failedPlays ?? 0) + 1;
      return Promise.reject(new DOMException('This sentence will not play (test).', 'NotSupportedError'));
    }
    return play.call(this);
  };
  document.addEventListener('DOMContentLoaded', () => {
    new MutationObserver(() => {
      const toast = document.getElementById('toast');
      if (toast && !toast.hidden && toast.textContent) window.__toasts.push(toast.textContent);
    }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
  });
};

const spokenNow = page => page.evaluate(() => { const h = CSS.highlights.get('reading'); return h ? [...h].map(r => r.toString()).join('') : null; });
const twice = list => [...new Set(list.filter((text, i) => list.indexOf(text) !== i))];

test('natural voices keep going: a long read, skips, page turns and a failed engine', async ({ browser }, testInfo) => {
  ({ URL, listen, close } = await origin());
  const server = await listen(DIST);

  // ---------------- The engine outlasts eSpeak's leak ----------------
  // eSpeak leaks memory on every sentence. It used to stop reading after
  // about 70 to 95 long sentences, and to crash the page after about 150
  // short ones: the case here. Fast speech makes each sentence quicker.
  {
    const context = await browser.newContext();
    await keepVoiceDownloads(context);
    const page = await context.newPage();
    let crashed = false;
    page.on('crash', () => { crashed = true; });
    const warnings = [];
    page.on('worker', worker => worker.on('console', message => message.type() === 'warning' && warnings.push(message.text())));
    page.on('console', message => message.type() === 'warning' && warnings.push(message.text()));
    await page.goto(URL);
    await page.waitForSelector('#paper h1');
    const phrases = ['Chapter one.', 'Turn the page.', 'Good night, moon.', 'She smiled.', 'It was late.', 'Nobody answered.'];
    const sentences = Array.from({ length: 200 }, (_, i) => phrases[i % phrases.length]);
    const result = await page.evaluate(async sentences => {
      const voice = 'en_US-kristin-medium';
      const model = `https://huggingface.co/rhasspy/piper-voices/resolve/a6a610ca99eea18a5730d7db5b46ad129b80d5ac/en/en_US/kristin/medium/${voice}.onnx`;
      const worker = new Worker('voice/worker.js', { type: 'module' });
      const reply = (job, send) => new Promise(resolve => {
        worker.onmessage = ({ data }) => { if (['ready', 'failed'].includes(data.type) || (data.job === job && ['audio', 'error'].includes(data.type))) resolve(data); };
        worker.postMessage(send);
      });
      const loaded = await reply(0, { type: 'load', voice: { id: voice, model, config: `${model}.json` } });
      if (loaded.type !== 'ready') return { made: 0, failures: [loaded.message] };
      let made = 0;
      const failures = [];
      for (const [i, text] of sentences.entries()) {
        const answer = await reply(i + 1, { type: 'speak', job: i + 1, voice, text, lang: 'en', rate: 2 });
        if (answer.type === 'audio' && answer.wav.byteLength > 44) made += 1;
        else failures.push(`#${i + 1}: ${answer.message}`);
      }
      return { made, failures };
    }, sentences);
    check('the voice engine makes 200 sentences without failing or crashing the page', result.made === 200 && !crashed, `${result.made} made; ${result.failures.slice(0, 3).join(' | ')}${crashed ? '; the page crashed' : ''}`);
    check('…and eSpeak is replaced before it runs out, never after failing', !warnings.some(text => text.includes('eSpeak failed')), warnings.join(' | '));
    await context.close();
  }

  // ---------------- In the app ----------------
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  await keepVoiceDownloads(context);
  await context.addInitScript(DEVICE);
  await context.addInitScript(WATCH_WORKER);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(URL);
  await page.waitForSelector('#paper h1');
  // Read as from every second visit on: isolated, so on several threads.
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  await page.reload();
  await page.waitForSelector('#paper h1');
  await page.click('#listen');
  await page.selectOption('#playerVoice', 'piper:en_US-kristin-medium');
  await page.waitForFunction(() => window.__audio.length >= 1, null, { timeout: 120000 });
  const cores = await page.evaluate(() => navigator.hardwareConcurrency);
  const threads = Math.min(4, cores);
  check('in the app the voice runs on every core up to four', await page.evaluate(() => crossOriginIsolated) && JSON.stringify(await page.evaluate(() => window.__threads)) === `[${threads}]`, JSON.stringify({ cores, threads: await page.evaluate(() => window.__threads) }));

  // Skipping and pausing while the next sentences are being made: none is made twice.
  await page.click('#playerForward');
  await page.click('#playerForward');
  await page.waitForFunction(() => window.__audio.length >= 2);
  await page.click('#playerToggle');
  await page.click('#playerToggle');
  await page.click('#playerBack');
  const heard = await audioCount(page);
  await page.waitForFunction(count => window.__audio.length >= count + 2, heard, { timeout: 60000 });
  const started = await page.evaluate(() => window.__started);
  check('skipping and pausing never make a sentence twice', started.length >= 4 && twice(started).length === 0, JSON.stringify(twice(started)));

  // The next page's first sentences are made while this page's last one is read.
  await page.click('#playerClose');
  const last = 'The goal is to make the next thought easy to follow.';
  await page.evaluate(last => {
    const walker = document.createTreeWalker(document.getElementById('paper'), NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const index = walker.currentNode.textContent.indexOf(last);
      if (index < 0) continue;
      const range = document.createRange();
      range.setStart(walker.currentNode, index);
      range.setEnd(walker.currentNode, index + last.length);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      document.getElementById('paper').dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      return;
    }
    throw new Error('The last sentence of page 1 was not found.');
  }, last);
  await page.click('#listenSelection');
  // Once page 1's last sentence plays, nothing should make the reader wait.
  await page.waitForFunction(last => window.__audio.at(-1)?.text === last, last, { timeout: 60000 });
  await page.evaluate(() => { window.__statuses = []; });
  await page.waitForFunction(last => document.getElementById('pagenum').value === '2' && window.__audio.at(-1).text !== last, last, { timeout: 60000 });
  const first = await spokenNow(page);
  const asked = await page.evaluate(first => window.__speak.find(s => s.text === first), first);
  const statuses = await page.evaluate(() => window.__statuses);
  check('page 2’s first sentence was made while page 1 was still being read', asked?.page === 1, JSON.stringify({ first, asked }));
  check('…so it plays as the page turns, without “Preparing…”', !statuses.some(s => s.startsWith('Preparing')), JSON.stringify(statuses));

  // An engine that fails is started again and reading goes on.
  const before = await audioCount(page);
  await page.evaluate(() => window.__workers.at(-1).dispatchEvent(new ErrorEvent('error', { message: 'out of memory (test)' })));
  await page.waitForFunction(count => window.__audio.length >= count + 2, before, { timeout: 120000 });
  const workers = await page.evaluate(() => ({ made: window.__workers.length, terminated: window.__terminated, threads: window.__threads, toasts: window.__toasts }));
  check('a failed voice engine is replaced, and reading goes on', workers.made === 2 && workers.terminated === 1 && !workers.toasts.some(t => /stopped/i.test(t)), JSON.stringify(workers));
  check('…on as many threads as before', JSON.stringify(workers.threads) === JSON.stringify([threads, threads]), JSON.stringify(workers.threads));

  // A sentence whose audio will not play is skipped.
  const beforeSkip = await audioCount(page);
  await page.evaluate(() => { window.__failNextPlay = true; });
  await page.waitForFunction(count => window.__failedPlays === 1 && window.__audio.length >= count + 2, beforeSkip, { timeout: 120000 });
  check('a sentence that will not play is skipped, and reading goes on', !(await page.evaluate(() => window.__toasts)).some(t => /stopped/i.test(t)), JSON.stringify(await page.evaluate(() => window.__toasts)));
  check('no page errors', errors.length === 0, errors.join(' | '));
  await context.close();

  // ---------------- The engine's memory is given back after reading ----------------
  {
    const context = await browser.newContext({ viewport: { width: 1200, height: 800 } });
    await keepVoiceDownloads(context);
    // The voice downloads only when the test lets it.
    let finishDownload;
    const downloadAllowed = new Promise(resolve => { finishDownload = resolve; });
    await context.route(/en_US-kristin-medium\.onnx$/, async route => { await downloadAllowed; await route.fallback(); });
    await context.addInitScript(DEVICE);
    await context.addInitScript(WATCH_WORKER);
    await context.clock.install();
    const page = await context.newPage();
    await page.goto(URL);
    await page.waitForSelector('#paper h1');
    await page.click('#listen');
    await page.selectOption('#playerVoice', 'piper:en_US-kristin-medium');
    await page.waitForFunction(() => document.getElementById('playerStatus').textContent.startsWith('Downloading Kristin'));
    await page.click('#playerClose');
    await page.clock.fastForward('02:05');
    check('closing the player does not cut off a voice still downloading', await page.evaluate(() => window.__terminated) === 0);
    finishDownload();
    await page.waitForFunction(() => window.__ready === 1, null, { timeout: 120000 });
    await page.clock.fastForward('01:00');
    check('the engine stays a while after the player closes', await page.evaluate(() => window.__terminated) === 0);
    await page.clock.fastForward('01:00');
    check('…and is then let go, giving its memory back', await page.evaluate(() => window.__terminated) === 1);
    await page.click('#listen');
    await page.waitForFunction(() => window.__audio.length >= 2, null, { timeout: 120000 });
    check('listening again loads the voice, from the cache, in a new engine', await page.evaluate(() => window.__workers.length) === 2);
    await context.close();
  }
  await close(server);
});

test('natural voices use several cores once Margin is isolated, and one if they cannot', async ({ browser }) => {
  ({ URL, listen, close } = await origin());
  const server = await listen(DIST);
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  await keepVoiceDownloads(context);
  await context.addInitScript(DEVICE);
  await context.addInitScript(WATCH_WORKER);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(URL);
  await page.waitForSelector('#paper h1');
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));

  // Two engines in one page, one held to a single thread, make the same
  // sentences in turn, so that other work on the machine slows both alike.
  const sentences = [
    'Software is read far more often than it is written.',
    'Every name is a small promise about what a thing does.',
    'A good function fits in your head, and tells you why it exists.',
    'When the code is hard to change, the design is telling you something.',
    'Tests are the first readers of the code, and the most patient ones.',
    'The goal is to make the next thought easy to follow.',
  ];
  const race = sentences => page.evaluate(async sentences => {
    const voice = 'en_US-kristin-medium';
    const model = `https://huggingface.co/rhasspy/piper-voices/resolve/a6a610ca99eea18a5730d7db5b46ad129b80d5ac/en/en_US/kristin/medium/${voice}.onnx`;
    const engine = async threads => {
      const worker = new Worker('voice/worker.js', { type: 'module' });
      const reply = (job, send) => new Promise(resolve => {
        worker.onmessage = ({ data }) => { if (['ready', 'failed'].includes(data.type) || (data.job === job && ['audio', 'error'].includes(data.type))) resolve(data); };
        worker.postMessage(send);
      });
      const loaded = await reply(0, { type: 'load', voice: { id: voice, model, config: `${model}.json` }, threads });
      if (loaded.type !== 'ready') throw new Error(loaded.message);
      let job = 0;
      const result = { threads: loaded.threads, ms: 0, durations: [] };
      const speak = async (text, timed = true) => {
        const start = performance.now();
        const answer = await reply(++job, { type: 'speak', job, voice, text, lang: 'en', rate: 1 });
        if (answer.type !== 'audio') throw new Error(answer.message);
        if (!timed) return;
        result.ms += performance.now() - start;
        result.durations.push((answer.wav.byteLength - 44) / 2 / 22050);
      };
      // The first sentence also starts eSpeak and warms the engine up.
      await speak('Hello.', false);
      return { result, speak, stop: () => worker.terminate() };
    };
    try {
      const one = await engine(1);
      const all = await engine(undefined);
      for (const text of sentences) {
        await one.speak(text);
        await all.speak(text);
      }
      one.stop();
      all.stop();
      return { isolated: crossOriginIsolated, one: one.result, all: all.result };
    } catch (error) {
      return { error: error.message };
    }
  }, sentences);
  const first = await race([]);
  check('the first visit, which the service worker does not answer, runs the voice on one thread', first.isolated === false && first.all?.threads === 1, JSON.stringify(first));
  await page.reload();
  await page.waitForSelector('#paper h1');
  const { isolated, one, all, error } = await race(sentences);
  const cores = await page.evaluate(() => navigator.hardwareConcurrency);
  const seconds = list => list?.map(d => d.toFixed(2)).join(' ');
  console.log(`Six sentences: ${Math.round(one?.ms)} ms on one thread, ${Math.round(all?.ms)} ms on ${all?.threads} (${cores} cores)`);
  check('from the next visit Margin is isolated, and the voice runs on every core up to four', isolated === true && one?.threads === 1 && all?.threads === Math.min(4, cores), JSON.stringify({ cores, isolated, one, all, error }));
  check('…which makes sentences faster', cores < 2 || all?.ms < one?.ms * 0.8, `${Math.round(one?.ms)} ms on one thread, ${Math.round(all?.ms)} ms on ${all?.threads}`);
  check('…and the same speech: each sentence about as long', all?.durations.length === sentences.length && all.durations.every((d, i) => Math.abs(d - one.durations[i]) <= 0.3 * one.durations[i]), `${seconds(one?.durations)} s → ${seconds(all?.durations)} s`);

  await context.close();
  await close(server);

  // ---------------- A thread that does not start ----------------
  // Safari can fail to start the engine's threads (WebKit bug 322883), and
  // the engine would then wait for them forever. Here the server isolates
  // the page itself, with no service worker, so that it can fail the
  // threads' scripts or never send them.
  let threadScripts = 'fail';
  const isolating = await listen(DIST, (request, response) => {
    response.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    response.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    if (!request.url.includes('ort-wasm-simd-threaded.mjs?thread=')) return false;
    if (threadScripts === 'fail') response.writeHead(404).end();
    return true;
  });
  const plain = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1200, height: 800 } });
  await keepVoiceDownloads(plain);
  await plain.addInitScript(DEVICE);
  await plain.addInitScript(WATCH_WORKER);
  const reader = await plain.newPage();
  reader.on('pageerror', error => errors.push(error.message));
  for (const [mode, what] of [['fail', 'fails to load'], ['never come', 'never comes']]) {
    threadScripts = mode;
    await reader.goto(URL);
    await reader.waitForSelector('#paper h1');
    const startedAt = Date.now();
    await reader.click('#listen');
    await reader.selectOption('#playerVoice', 'piper:en_US-kristin-medium');
    await reader.waitForFunction(() => window.__audio.length >= 2, null, { timeout: 120000 });
    const fallback = await reader.evaluate(() => ({ isolated: crossOriginIsolated, workers: window.__workers.length, loads: window.__loads, threads: window.__threads, toasts: window.__toasts }));
    check(`if a thread’s script ${what}, the engine starts again on one thread and reads`, fallback.isolated && fallback.workers === 2 && JSON.stringify(fallback.loads) === '[null,1]' && JSON.stringify(fallback.threads) === '[1]' && !fallback.toasts.some(t => /could not|stopped/i.test(t)), JSON.stringify({ ...fallback, seconds: Math.round((Date.now() - startedAt) / 1000) }));
  }
  check('no page errors', errors.length === 0, errors.join(' | '));
  await plain.close();
  await close(isolating);
});
