// Phones and touch screens, emulated in Chromium: selecting text with a long
// press, the size and placement of every control, and tap feedback.
const { test, devices } = require('@playwright/test');
const { check, origin, fakeTranslation, DIST } = require('./helpers.cjs');

const PHONES = { 'iPhone 13': devices['iPhone 13'], 'Pixel 7': devices['Pixel 7'], 'Galaxy S8 (360 px)': devices['Galaxy S8'], 'iPhone SE (320 px)': devices['iPhone SE'] };

/** One device voice, so the player opens at once. */
const DEVICE_SPEECH = () => {
  const voices = [{ name: 'Samantha', lang: 'en-US', voiceURI: 'samantha', localService: true, default: true }];
  class Utterance { constructor(text) { Object.assign(this, { text, lang: '', rate: 1, voice: null }); } }
  const synth = { getVoices: () => voices, speak(u) { setTimeout(() => u.onstart?.({}), 0); }, cancel() {}, pause() {}, resume() {}, addEventListener() {} };
  Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
  window.SpeechSynthesisUtterance = Utterance;
};

let site;
test.beforeAll(async () => {
  const { URL, listen, close } = await origin();
  const server = await listen(DIST);
  site = { URL, close: () => close(server) };
});
test.afterAll(() => site.close());

async function openPhone(browser, device) {
  const context = await browser.newContext({ ...device });
  await context.addInitScript(DEVICE_SPEECH);
  await fakeTranslation(context, 'تصمیم');
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(site.URL);
  await page.waitForSelector('#paper h1');
  return { context, page, errors };
}

/**
 * Selects as a phone does: a finger goes down, the browser takes the long
 * press (touchcancel), the word is selected and then its handles extend it.
 * No mouseup is fired.
 */
async function longPressSelect(page, cdp, word, extendTo) {
  const point = await page.evaluate(word => {
    const p = [...document.querySelectorAll('#paper p')].find(p => p.textContent.includes(word));
    const r = p.getBoundingClientRect();
    return { x: r.left + 40, y: r.top + 10 };
  }, word);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  await page.evaluate(([word, extendTo]) => {
    const p = [...document.querySelectorAll('#paper p')].find(p => p.textContent.includes(word));
    const text = [...p.childNodes].find(n => n.nodeType === 3 && n.textContent.includes(word));
    const start = text.textContent.indexOf(word);
    const range = document.createRange();
    range.setStart(text, start);
    range.setEnd(text, start + word.length);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    if (extendTo) setTimeout(() => getSelection().extend(text, text.textContent.indexOf(extendTo) + extendTo.length), 150);
  }, [word, extendTo]);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  // The toolbar waits for the handles to settle.
  await page.waitForTimeout(800);
}

test('selecting text with a long press shows the toolbar; Highlight and Translate work', async ({ browser }, testInfo) => {
  for (const name of ['iPhone 13', 'Pixel 7']) {
    const { context, page, errors } = await openPhone(browser, PHONES[name]);
    const cdp = await context.newCDPSession(page);
    await longPressSelect(page, cdp, 'name', 'boundary');
    const bar = await page.evaluate(() => { const b = document.getElementById('selectionbar'); const r = b.getBoundingClientRect(); return { hidden: b.hidden, top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right) }; });
    const selection = await page.evaluate(() => { const r = getSelection().getRangeAt(0).getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), text: getSelection().toString() }; });
    check(`${name}: a long-press selection shows the toolbar`, !bar.hidden, JSON.stringify({ bar, selection }));
    check(`${name}: the toolbar is clear of the selection, its handles and the phone's own menu`, bar.top > selection.bottom + 20 || bar.bottom < selection.top - 50, JSON.stringify({ bar, selection }));
    check(`${name}: the toolbar acts on the whole selection`, selection.text === 'name, every boundary' && !(await page.isDisabled('#highlight')), selection.text);
    await page.screenshot({ path: testInfo.outputPath(`${name}-toolbar.png`) });

    // Tapping the toolbar clears the browser's selection first, as phones do.
    await page.evaluate(() => getSelection().removeAllRanges());
    await page.tap('#highlight');
    await page.waitForFunction(() => document.getElementById('notecount').textContent === '1', null, { timeout: 5000 }).catch(() => {});
    const kept = await page.evaluate(() => ({ notes: document.getElementById('notecount').textContent, drawn: [...(CSS.highlights.get('kept') ?? [])].map(r => r.toString()) }));
    check(`${name}: tapping Highlight keeps the passage`, kept.notes === '1' && kept.drawn.includes('name, every boundary'), JSON.stringify(kept));

    await page.touchscreen.tap(20, 300);
    await longPressSelect(page, cdp, 'decision');
    await page.evaluate(() => getSelection().removeAllRanges());
    await page.tap('#translate');
    await page.waitForFunction(() => document.getElementById('translationResult').textContent.includes('تصمیم'), null, { timeout: 5000 }).catch(() => {});
    const popup = await page.evaluate(() => { const t = document.getElementById('translation'); const r = t.getBoundingClientRect(); return { hidden: t.hidden, word: document.getElementById('lookupWord').textContent, result: document.getElementById('translationResult').textContent.trim(), top: r.top, bottom: r.bottom, left: r.left, right: r.right, vw: innerWidth, vh: innerHeight }; });
    check(`${name}: tapping Translate translates the selection`, !popup.hidden && popup.word === 'decision' && popup.result.includes('تصمیم'), JSON.stringify(popup));
    check(`${name}: the translation is on screen`, popup.left >= 0 && popup.right <= popup.vw && popup.top >= 0 && popup.bottom <= popup.vh, JSON.stringify(popup));
    check(`${name}: no page errors`, errors.length === 0, errors.join(' | '));
    await context.close();
  }
});

/** Every visible control in `scope`: its size, place and font size. */
const controls = (page, scope) => page.$$eval(`${scope} button, ${scope} select, ${scope} input:not([type=file]), ${scope} summary`, elements => elements
  .filter(el => el.getBoundingClientRect().width && !el.closest('[hidden]'))
  .map(el => { const r = el.getBoundingClientRect(); return { id: el.id || el.className || el.localName, tag: el.localName, w: Math.round(r.width), h: Math.round(r.height), left: Math.round(r.left), right: Math.round(r.right), font: parseFloat(getComputedStyle(el).fontSize) }; }));
const describe = list => list.map(c => `${c.id} ${c.w}x${c.h}`).join(', ');

test('every control is big enough for a finger, on screen, and does not make iPhone zoom', async ({ browser }, testInfo) => {
  for (const [name, device] of Object.entries(PHONES)) {
    const { context, page } = await openPhone(browser, device);
    const width = await page.evaluate(() => innerWidth);
    await page.tap('#listen');
    await page.waitForSelector('#player:not([hidden])');
    const all = [...await controls(page, 'header'), ...await controls(page, 'footer'), ...await controls(page, '#player')];
    // The page number field sits in its label, which is the larger target.
    const short = all.filter(c => c.h < (c.id === 'pagenum' ? 36 : 44));
    const narrow = all.filter(c => c.w < 36);
    check(`${name}: controls are at least 44 px tall`, short.length === 0, describe(short));
    check(`${name}: controls are at least 36 px wide`, narrow.length === 0, describe(narrow));
    check(`${name}: player buttons are at least 40 px wide`, all.filter(c => c.tag === 'button' && /^player/.test(c.id)).every(c => c.w >= 40), describe(all.filter(c => /^player/.test(c.id))));
    const off = all.filter(c => c.left < 0 || c.right > width);
    check(`${name}: nothing is off screen`, off.length === 0, describe(off));
    const small = all.filter(c => /^(input|select)$/.test(c.tag) && c.font < 16);
    check(`${name}: form fields are at least 16 px, so iPhone does not zoom in`, small.length === 0, small.map(c => `${c.id} ${c.font}px`).join(', '));
    const voice = await page.$eval('#playerVoice', s => s.selectedOptions[0].textContent);
    check(`${name}: the player shows which voice reads`, voice === 'Samantha · auto', voice);
    await page.screenshot({ path: testInfo.outputPath(`${name}-player.png`) });
    await context.close();
  }
});

test('the selection toolbar, translation popup and drawers fit a 360 px phone', async ({ browser }, testInfo) => {
  const { context, page } = await openPhone(browser, PHONES['Galaxy S8 (360 px)']);
  const cdp = await context.newCDPSession(page);
  const tooSmall = list => list.filter(c => c.h < 44 || c.w < 36);
  for (const [toggle, panel, close] of [['#libraryToggle', '#libraryPanel', '#closeLibrary'], ['#notesToggle', '#notesPanel', '#closeNotes']]) {
    await page.tap(toggle);
    await page.waitForSelector(`${panel}:not([hidden])`);
    await page.waitForTimeout(300);
    const list = (await controls(page, panel)).filter(c => !/^(book-remove|import)$/.test(c.id));
    check(`${panel}: controls are large enough`, tooSmall(list).length === 0, describe(tooSmall(list)));
    await page.tap(close);
  }
  await longPressSelect(page, cdp, 'name');
  const bar = await controls(page, '#selectionbar');
  check('selection toolbar buttons are large enough', bar.length === 3 && tooSmall(bar).length === 0, describe(bar));
  await page.tap('#translate');
  await page.waitForSelector('#translation:not([hidden])');
  await page.tap('#translation summary');
  // The popup moves into place when the details open (one frame later).
  await page.waitForFunction(() => document.getElementById('translation').getBoundingClientRect().bottom <= innerHeight, null, { timeout: 2000 }).catch(() => {});
  const popup = await controls(page, '#translation');
  const popupSmall = popup.filter(c => c.h < (c.tag === 'summary' ? 36 : 44));
  check('translation popup controls are large enough', popupSmall.length === 0, describe(popupSmall));
  const menus = popup.filter(c => c.tag === 'select');
  check('the language and service menus do not make iPhone zoom', menus.length === 3 && menus.every(c => c.font >= 16), JSON.stringify(menus));
  const popupBox = () => page.$eval('#translation', el => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, vw: innerWidth, vh: innerHeight }; });
  const onScreen = box => box.left >= 0 && box.right <= box.vw && box.top >= 0 && box.bottom <= box.vh;
  let box = await popupBox();
  check('the translation popup is on screen', onScreen(box), JSON.stringify(box));

  // A reader who has not chosen a service is offered the download.
  await page.evaluate(() => {
    localStorage.removeItem('margin-translation-service');
    document.getElementById('source').dispatchEvent(new Event('change'));
  });
  await page.waitForSelector('#translationResult .offer');
  const offer = await controls(page, '#translationResult .offer');
  check('the download offer’s buttons are large enough', offer.length === 2 && tooSmall(offer).length === 0, describe(offer));
  box = await popupBox();
  check('the download offer is on screen', onScreen(box), JSON.stringify(box));
  await page.screenshot({ path: testInfo.outputPath('offer-360.png') });
  await context.close();
});

test('a tapped button does not stay lit; a mouse still shows hover', async ({ browser }) => {
  const background = (page, selector) => page.$eval(selector, el => getComputedStyle(el).backgroundColor);
  const phone = await openPhone(browser, PHONES['iPhone 13']);
  await phone.page.tap('#listen');
  await phone.page.waitForSelector('#player:not([hidden])');
  await phone.page.tap('#playerToggle');
  await phone.page.waitForTimeout(200);
  check('a tapped pause button is not left highlighted', await background(phone.page, '#playerToggle') === 'rgba(0, 0, 0, 0)', await background(phone.page, '#playerToggle'));
  check('Listen stays lit while reading', await background(phone.page, '#listen') !== 'rgba(0, 0, 0, 0)');
  await phone.context.close();

  const context = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  await context.addInitScript(DEVICE_SPEECH);
  const page = await context.newPage();
  await page.goto(site.URL);
  await page.waitForSelector('#paper h1');
  await page.click('#listen');
  await page.waitForSelector('#player:not([hidden])');
  await page.hover('#playerToggle');
  check('a mouse over a player button highlights it', await background(page, '#playerToggle') === 'rgb(72, 98, 80)', await background(page, '#playerToggle'));
  await page.mouse.move(600, 400);
  check('the highlight goes when the mouse leaves', await background(page, '#playerToggle') === 'rgba(0, 0, 0, 0)');
  await context.close();
});
