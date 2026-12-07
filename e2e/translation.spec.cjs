/**
 * Translation on the reader's device, with Mozilla's real English ↔ Persian
 * models: the first translation offers the download, after which text is
 * translated in the browser, never sent to MyMemory, and still translated
 * offline. Choosing MyMemory, and pairs the device cannot translate, still
 * work online.
 *
 * The models are served from dist/, where global-setup.cjs puts them.
 */
const { test } = require('@playwright/test');
const fs = require('node:fs');
const { check, origin, fakeTranslation, DIST } = require('./helpers.cjs');

const PERSIAN = /[؀-ۿ]/;

async function selectPhrase(page, phrase) {
  await page.evaluate(phrase => {
    const walker = document.createTreeWalker(document.getElementById('paper'), NodeFilter.SHOW_TEXT);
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

async function translate(page, phrase) {
  await selectPhrase(page, phrase);
  await page.click('#translate');
  await page.waitForSelector('#translation:not([hidden])');
}

/** The translation shown, once there is one in `lang`. */
async function result(page, lang) {
  await page.waitForSelector(`#translationResult [lang="${lang}"]`, { timeout: 90000 });
  return page.textContent(`#translationResult [lang="${lang}"]`);
}

const offerText = page => page.textContent('#translationResult .offer .message');
const offerButtons = page => page.$$eval('#translationResult .offer button', buttons => buttons.map(button => button.textContent));
const keptModels = page => page.evaluate(async () => (await (await caches.open('margin-translation-models')).keys()).length);

/** Records requests for model files, which the page downloads from beside the app. */
function watchModelDownloads(page) {
  const downloads = [];
  page.on('request', request => {
    if (request.url().includes('/translate/models/')) downloads.push(new URL(request.url()).pathname);
  });
  return downloads;
}

function watchErrors(page) {
  const errors = [];
  page.on('pageerror', error => errors.push(`pageerror: ${error.message}`));
  page.on('console', message => {
    if (message.type() === 'error' && !/ERR_INTERNET_DISCONNECTED|Failed to load resource/.test(message.text())) errors.push(`console: ${message.text()}`);
  });
  return errors;
}

test('text is translated on the device after one download, and then offline', async ({ browser }, testInfo) => {
  test.setTimeout(240000);
  const { URL, listen, close } = await origin();
  const server = await listen(DIST);
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  const online = await fakeTranslation(context, 'from MyMemory', { chooseOnline: false });
  const page = await context.newPage();
  const downloads = watchModelDownloads(page);
  const errors = watchErrors(page);
  await page.goto(URL);
  await page.waitForSelector('#paper h1');
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));

  // ---------------- The first translation offers the download ----------------
  await translate(page, 'decision');
  await page.waitForSelector('#translationResult .offer');
  check('the first translation offers to translate on the device', (await offerText(page)).startsWith('Translate on this device?'), await offerText(page));
  check('the offer says how big the download is, and offers MyMemory instead', JSON.stringify(await offerButtons(page)) === JSON.stringify(['Download · 15 MB', 'Use MyMemory online']), JSON.stringify(await offerButtons(page)));
  check('nothing is translated or downloaded before the reader chooses', online.length === 0 && downloads.length === 0);
  await page.screenshot({ path: testInfo.outputPath('offer.png') });

  await page.evaluate(() => {
    window.shownMessages = [];
    new MutationObserver(() => window.shownMessages.push(document.getElementById('translationResult').textContent))
      .observe(document.getElementById('translationResult'), { childList: true, subtree: true, characterData: true });
  });
  await page.click('#translationResult .offer .primary');
  const decision = await result(page, 'fa');
  const messages = await page.evaluate(() => window.shownMessages);
  check('the download shows its progress', messages.some(message => /^Downloading English → Persian · \d+%$/.test(message)), JSON.stringify([...new Set(messages)]));
  check('“decision” is translated into Persian on the device', PERSIAN.test(decision) && decision !== 'from MyMemory', decision);
  check('the three model files are downloaded and kept', downloads.length === 3 && downloads.every(file => file.includes('/en-fa/')) && await keptModels(page) === 3, JSON.stringify(downloads));
  check('the choice is kept, and the settings show it', await page.evaluate(() => localStorage.getItem('margin-translation-service')) === 'device' && await page.inputValue('#service') === 'device');
  check('the settings say the text stays on the device', (await page.textContent('#serviceNote')).includes('stays on this device'), await page.textContent('#serviceNote'));
  await page.click('#saveWord');
  await page.waitForFunction(() => document.getElementById('saveWord').textContent.includes('saved'));
  check('a word translated on the device can be saved', true);
  await page.screenshot({ path: testInfo.outputPath('translated.png') });
  await page.keyboard.press('Escape');

  await translate(page, 'Software is read far more often than it is written.');
  const sentence = await result(page, 'fa');
  check('a whole sentence is translated', PERSIAN.test(sentence) && sentence.split(/\s+/).length >= 5, sentence);
  check('nothing was sent to MyMemory', online.length === 0, JSON.stringify(online));
  await page.keyboard.press('Escape');

  // ---------------- Offline ----------------
  await context.setOffline(true);
  await page.reload();
  await page.waitForSelector('#paper h1');
  // From here the page is cross-origin isolated, as from every second visit.
  check('after a reload the page is cross-origin isolated', await page.evaluate(() => crossOriginIsolated));
  await translate(page, 'boundary');
  const offline = await result(page, 'fa');
  check('offline, the device still translates', PERSIAN.test(offline), offline);
  check('offline, nothing more is downloaded', downloads.length === 3, JSON.stringify(downloads));
  await page.keyboard.press('Escape');
  await context.setOffline(false);

  // ---------------- Persian into English ----------------
  const persian = testInfo.outputPath('persian.txt');
  fs.writeFileSync(persian, 'کتاب کوچک\n\nخانه در انتهای خیابان است. هر روز صبح، پیرزن پنجره را باز می‌کند و به بچه‌ها سلام می‌کند.\n');
  await page.setInputFiles('#file', persian);
  await page.waitForFunction(() => document.getElementById('paper').textContent.includes('خانه در انتهای'));
  await translate(page, 'خانه در انتهای خیابان است.');
  await page.click('#translation summary');
  await page.selectOption('#source', 'fa');
  await page.selectOption('#target', 'en');
  await page.waitForSelector('#translationResult .offer');
  check('another pair offers its own model', (await offerText(page)) === 'Persian → English needs a 15 MB download to translate on this device.', await offerText(page));
  check('…or translating online just this once', JSON.stringify(await offerButtons(page)) === JSON.stringify(['Download · 15 MB', 'Translate online this time']), JSON.stringify(await offerButtons(page)));
  await page.click('#translationResult .offer .primary');
  const english = await result(page, 'en');
  check('Persian is translated into English', /house/i.test(english) && /street/i.test(english), english);
  check('only the Persian → English model was downloaded', downloads.length === 6 && downloads.slice(3).every(file => file.includes('/fa-en/')), JSON.stringify(downloads.slice(3)));
  await page.screenshot({ path: testInfo.outputPath('persian-english.png') });
  await page.keyboard.press('Escape');

  // Back to English: the engine swaps the models it holds.
  await page.click('#libraryToggle');
  await page.locator('.book-open', { hasText: 'The craft of readable code' }).click();
  await page.waitForSelector('#paper h1');
  await translate(page, 'Every name');
  await page.selectOption('#source', 'en');
  await page.selectOption('#target', 'fa');
  const again = await result(page, 'fa');
  check('switching back to English → Persian still translates', PERSIAN.test(again), again);
  check('still nothing was sent to MyMemory', online.length === 0, JSON.stringify(online));

  check('no errors', errors.length === 0, errors.join(' | '));
  await context.close();
  await close(server);
});

test('MyMemory can be chosen instead, and translates pairs the device cannot', async ({ browser }, testInfo) => {
  const { URL, listen, close } = await origin();
  const server = await listen(DIST);
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  const online = await fakeTranslation(context, 'تصمیم', { chooseOnline: false });
  const page = await context.newPage();
  const downloads = watchModelDownloads(page);
  const errors = watchErrors(page);
  await page.goto(URL);
  await page.waitForSelector('#paper h1');

  await translate(page, 'decision');
  await page.waitForSelector('#translationResult .offer');
  await page.click('text=Use MyMemory online');
  check('choosing MyMemory translates online', (await result(page, 'fa')) === 'تصمیم' && online.length === 1);
  check('the choice is kept, and the settings say text is sent to MyMemory', await page.evaluate(() => localStorage.getItem('margin-translation-service')) === 'online'
    && await page.inputValue('#service') === 'online' && (await page.textContent('#serviceNote')).includes('sent to MyMemory'));
  await page.keyboard.press('Escape');
  await translate(page, 'boundary');
  await result(page, 'fa');
  check('later translations go straight to MyMemory', online.length === 2);

  // Changing the service while the popup is open asks again for the download.
  await page.click('#translation summary');
  await page.selectOption('#service', 'device');
  await page.waitForSelector('#translationResult .offer');
  check('choosing the device offers its download', (await offerText(page)).includes('needs a 15 MB download'), await offerText(page));
  await page.click('text=Translate online this time');
  await result(page, 'fa');
  // MyMemory's answer for this selection is kept for the session, so it is not asked again.
  check('translating online once keeps the device as the service', online.length === 2 && await page.inputValue('#service') === 'device', online.length);

  await page.selectOption('#target', 'ar');
  await page.waitForSelector('#translationResult .offer');
  check('a pair with no model on the device says so', (await offerText(page)) === 'English → Arabic can’t be translated on this device yet.', await offerText(page));
  check('…and the settings say Margin asks before using MyMemory', (await page.textContent('#serviceNote')).includes('asks before sending text to MyMemory'), await page.textContent('#serviceNote'));
  await page.screenshot({ path: testInfo.outputPath('no-model.png') });
  await page.click('text=Translate online this time');
  await result(page, 'ar');
  check('…and translates it online when asked', online.length === 3, online.length);
  check('nothing was downloaded', downloads.length === 0, JSON.stringify(downloads));
  check('no errors', errors.length === 0, errors.join(' | '));
  await context.close();
  await close(server);
});
