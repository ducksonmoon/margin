// Dictation end to end: TinyASR's real model (downloaded once, then kept in
// node_modules/.cache) hears recorded speech through Chromium's fake
// microphone, which plays a WAV file as if someone were talking.
const { test, chromium, devices } = require('@playwright/test');
const { check, origin, keepDictationDownloads, DIST } = require('./helpers.cjs');
const fs = require('node:fs');
const path = require('node:path');

const AUDIO = { en: path.join(__dirname, 'audio', 'english.wav'), fa: path.join(__dirname, 'audio', 'persian.wav') };
const SAID = {
  en: 'Alice was beginning to get very tired of sitting by her sister on the bank, and of having nothing to do.',
  fa: 'دیروز به کتابخانه رفتم و چند کتاب قدیمی امانت گرفتم.',
};
const LAST_WORDS = { en: 'nothing to do.', fa: 'امانت گرفتم.' };

/** Records what the text box shows as it changes, every status line, and the microphone streams opened. */
const WATCH = () => {
  window.__texts = [];
  window.__statuses = [];
  window.__streams = [];
  const open = navigator.mediaDevices?.getUserMedia?.bind(navigator.mediaDevices);
  if (open) {
    navigator.mediaDevices.getUserMedia = async constraints => {
      const stream = await open(constraints);
      window.__streams.push(stream);
      return stream;
    };
  }
  document.addEventListener('DOMContentLoaded', () => {
    const box = document.getElementById('dictateText');
    const status = document.getElementById('dictateStatus');
    setInterval(() => {
      if (box.value !== window.__texts.at(-1)?.text) window.__texts.push({ at: performance.now(), text: box.value });
    }, 50);
    new MutationObserver(() => window.__statuses.push(status.textContent)).observe(status, { childList: true, characterData: true, subtree: true });
  });
};

const micLabel = page => page.textContent('#dictateMic span');
const status = page => page.textContent('#dictateStatus');
const text = page => page.inputValue('#dictateText');
const untilMic = (page, label, timeout = 60_000) => page.waitForFunction(want => document.querySelector('#dictateMic span').textContent === want, label, { timeout });
const untilSaid = (page, words) => page.waitForFunction(want => document.getElementById('dictateText').value.includes(want), words, { timeout: 40_000 });
const microphoneOff = page => page.evaluate(() => window.__streams.length > 0 && window.__streams.every(stream => stream.getTracks().every(track => track.readyState === 'ended')));

/** A browser whose microphone plays `audio`, with the dictation downloads served from the local copy. */
async function openBrowser(profile, audio, options = {}) {
  const context = await chromium.launchPersistentContext(profile, {
    viewport: { width: 1200, height: 800 },
    permissions: ['microphone'],
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${audio}%noloop`],
    ...options,
  });
  const downloads = await keepDictationDownloads(context);
  await context.addInitScript(WATCH);
  const page = context.pages()[0] ?? await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(`pageerror: ${error.message}`));
  page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
  return { context, page, downloads, errors };
}

/** Dictates what the microphone plays, until `words` are written, then stops. */
async function dictate(page, words, { tap = false } = {}) {
  await page.evaluate(() => { window.__texts = []; });
  await (tap ? page.tap('#dictateMic') : page.click('#dictateMic'));
  await untilMic(page, 'Stop', 30_000);
  const listening = await page.evaluate(() => ({
    toggle: document.getElementById('dictateToggle').classList.contains('on'),
    pressed: document.getElementById('dictateMic').getAttribute('aria-pressed'),
    readOnly: document.getElementById('dictateText').readOnly,
  }));
  await untilSaid(page, words);
  await (tap ? page.tap('#dictateMic') : page.click('#dictateMic'));
  await untilMic(page, 'Start talking', 30_000);
  return listening;
}

test('dictation: download once, then talk, in English and Persian, and see the words as they are said', async ({}, testInfo) => {
  test.setTimeout(6 * 60_000);
  fs.mkdirSync(testInfo.outputDir, { recursive: true });
  const out = name => path.join(testInfo.outputDir, name);
  const site = await origin();
  let server = await site.listen(DIST);
  const profile = fs.mkdtempSync(out('profile-'));

  // ---- First visit: the model is downloaded when asked for ----
  let { context, page, downloads, errors } = await openBrowser(profile, AUDIO.en);
  await page.goto(site.URL);
  await page.waitForSelector('#paper h1');
  await page.click('#dictateToggle');
  await page.waitForSelector('#dictatePanel:not([hidden])');
  await page.waitForFunction(() => document.getElementById('dictateStatus').textContent);
  check('the Dictate button opens the dictation drawer', await page.getAttribute('#dictateToggle', 'aria-expanded') === 'true');
  check('it offers the download, saying its size and that speech stays on the device', await micLabel(page) === 'Download speech recognition (32 MB)' && /never leaves it.*32 MB/.test(await status(page)), await status(page));
  check('English is chosen for an English browser', await page.getAttribute('#dictateLanguages [data-lang="en"]', 'aria-pressed') === 'true');
  check('nothing is downloaded before the reader asks', downloads.length === 0, downloads.join(', '));

  await page.click('#dictateMic');
  await untilMic(page, 'Start talking');
  const statuses = await page.evaluate(() => window.__statuses);
  check('the download shows its progress', statuses.some(line => /^Downloading speech recognition: \d+ MB of 32 MB\.$/.test(line)), statuses.join(' → '));
  check('then it is ready', /^Ready\./.test(await status(page)), await status(page));
  check('the model and the voice detector are downloaded, once each', downloads.length === 2 && downloads.some(url => url.endsWith('/en-fa.tzf.gz')) && downloads.some(url => url.endsWith('/silero_vad.onnx.gz')), downloads.join(', '));

  // ---- English: the words appear while the speech plays, after what was there ----
  await page.fill('#dictateText', 'Note:');
  const listening = await dictate(page, LAST_WORDS.en);
  check('while listening, the header button is lit, the button says Stop, and the text waits', listening.toggle && listening.pressed === 'true' && listening.readOnly, JSON.stringify(listening));
  check('the English is written down word for word, after the text that was there', await text(page) === `Note: ${SAID.en}`, await text(page));
  const texts = await page.evaluate(() => window.__texts.filter(entry => entry.text.length > 'Note: '.length));
  const growing = texts.map(entry => entry.text.split(' ').length);
  check('the words appear as they are said, not all at the end', texts.length >= 5 && growing.at(-1) > growing[0] + 8, JSON.stringify(texts.map(entry => entry.text)));
  check('the first words appear seconds before the last', texts.length > 1 && texts.find(entry => entry.text.includes(LAST_WORDS.en)).at - texts[0].at > 2000, JSON.stringify(texts.map(entry => Math.round(entry.at))));
  check('when it stops, it says so', /^Done\./.test(await status(page)), await status(page));
  check('the microphone is turned off', await microphoneOff(page));
  check('and the header button is no longer lit', !(await page.$eval('#dictateToggle', button => button.classList.contains('on'))));
  await page.screenshot({ path: out('dictated-english.png') });

  // ---- Copy ----
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: site.URL });
  await page.click('#dictateCopy');
  check('Copy puts the text on the clipboard', await page.evaluate(() => navigator.clipboard.readText()) === `Note: ${SAID.en}`);

  // ---- The text and the model are kept ----
  await page.reload();
  await page.waitForSelector('#paper h1');
  await page.click('#dictateToggle');
  await untilMic(page, 'Start talking', 10_000);
  check('after a reload, the text is still there', await text(page) === `Note: ${SAID.en}`, await text(page));
  check('and the model is not downloaded again', downloads.length === 2, downloads.join(', '));

  // ---- Closing the drawer turns the microphone off ----
  await page.evaluate(() => { window.__streams = []; });
  await page.click('#dictateMic');
  await untilMic(page, 'Stop', 30_000);
  await page.click('#closeDictate');
  await untilMic(page, 'Start talking', 30_000);
  check('closing the drawer while listening turns the microphone off', await microphoneOff(page) && !(await page.$eval('#dictateToggle', button => button.classList.contains('on'))));
  check('no page errors in English', errors.length === 0, errors.join(' | '));
  await context.close();

  // ---- Offline, in Persian ----
  await site.close(server);
  ({ context, page, downloads, errors } = await openBrowser(profile, AUDIO.fa));
  await page.goto(site.URL);
  await page.waitForSelector('#paper h1');
  await page.click('#dictateToggle');
  await untilMic(page, 'Start talking', 10_000);
  await page.click('#dictateLanguages [data-lang="fa"]');
  check('فارسی can be chosen', await page.getAttribute('#dictateLanguages [data-lang="fa"]', 'aria-pressed') === 'true' && await page.getAttribute('#dictateLanguages [data-lang="en"]', 'aria-pressed') === 'false');

  // Clear asks twice.
  await page.click('#dictateClear');
  check('one tap on Clear only asks', await text(page) === `Note: ${SAID.en}` && await page.textContent('#dictateClear') === 'Tap again to clear');
  await page.click('#dictateClear');
  check('a second tap clears the text', await text(page) === '' && await page.textContent('#dictateClear') === 'Clear');

  await dictate(page, LAST_WORDS.fa);
  check('offline, the Persian is written down word for word', await text(page) === SAID.fa, await text(page));
  check('Persian text runs right to left', await page.$eval('#dictateText', box => box.matches(':dir(rtl)')));
  check('offline, nothing is downloaded', downloads.length === 0, downloads.join(', '));
  await page.screenshot({ path: out('dictated-persian-offline.png') });
  check('no page errors offline', errors.length === 0, errors.join(' | '));
  await context.close();

  // ---- On a phone: changing the language mid-dictation loses nothing ----
  server = await site.listen(DIST);
  const { defaultBrowserType, ...pixel } = devices['Pixel 7'];
  ({ context, page, downloads, errors } = await openBrowser(profile, AUDIO.fa, { ...pixel }));
  await page.goto(site.URL);
  await page.waitForSelector('#paper h1');
  await page.tap('#dictateToggle');
  await untilMic(page, 'Start talking', 10_000);
  check('the language chosen last time is remembered', await page.getAttribute('#dictateLanguages [data-lang="fa"]', 'aria-pressed') === 'true');
  await page.tap('#dictateClear');
  await page.tap('#dictateClear');
  await page.tap('#dictateLanguages [data-lang="en"]');
  await page.tap('#dictateMic');
  await untilMic(page, 'Stop', 30_000);
  // The recording starts with a second of silence: the reader notices the wrong language before talking.
  await page.tap('#dictateLanguages [data-lang="fa"]');
  check('the status follows the new language', /Persian/.test(await status(page)), await status(page));
  await untilSaid(page, LAST_WORDS.fa);
  await page.tap('#dictateMic');
  await untilMic(page, 'Start talking', 30_000);
  check('on a phone, after changing the language while listening, every word is there', await text(page) === SAID.fa, await text(page));
  await page.screenshot({ path: out('dictated-phone.png') });
  check('no page errors on the phone', errors.length === 0, errors.join(' | '));
  await context.close();
  await site.close(server);
});

test('dictation says what went wrong: a failed download, no microphone, a refused microphone', async ({}, testInfo) => {
  fs.mkdirSync(testInfo.outputDir, { recursive: true });
  const site = await origin();
  const server = await site.listen(DIST);
  // No fake microphone: this machine has none.
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 }, permissions: ['microphone'] });
  await context.route(/huggingface\.co\/TelegramMessenger\//, route => route.abort());
  const page = await context.newPage();
  await page.goto(site.URL);
  await page.waitForSelector('#paper h1');
  await page.click('#dictateToggle');
  await page.click('#dictateMic');
  await page.waitForFunction(() => document.getElementById('dictateStatus').classList.contains('error'), null, { timeout: 30_000 });
  check('a failed download says so', /^The download did not finish\./.test(await status(page)), await status(page));
  check('and offers the download again', await micLabel(page) === 'Download speech recognition (32 MB)' && !(await page.isDisabled('#dictateMic')));

  await context.unroute(/huggingface\.co\/TelegramMessenger\//);
  await keepDictationDownloads(context);
  await page.click('#dictateMic');
  await untilMic(page, 'Start talking');
  check('trying again works', /^Ready\./.test(await status(page)), await status(page));

  const untilError = () => page.waitForFunction(() => document.getElementById('dictateStatus').classList.contains('error'), null, { timeout: 30_000 });
  await page.click('#dictateMic');
  await untilError();
  check('without a microphone, it says so', await status(page) === 'No microphone was found.', await status(page));
  check('and nothing is left listening', await micLabel(page) === 'Start talking' && !(await page.$eval('#dictateToggle', button => button.classList.contains('on'))));

  // Headless Chromium cannot ask, so the refusal a browser gives is played here.
  await context.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError'));
  });
  await page.reload();
  await page.waitForSelector('#paper h1');
  await page.click('#dictateToggle');
  await untilMic(page, 'Start talking', 10_000);
  await page.click('#dictateMic');
  await untilError();
  check('a refused microphone says how to allow it', /^Margin may not use the microphone\. Allow it/.test(await status(page)), await status(page));
  await browser.close();
  await site.close(server);
});
