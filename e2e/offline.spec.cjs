/**
 * Margin as an offline, installable app: after one visit it opens and reads
 * without a connection, and a new version is offered, downloads only what
 * changed, and takes over when the reader reloads.
 */
const { test } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const { check, origin, DIST, FIXTURES } = require('./helpers.cjs');

const controlled = page => page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
const appCaches = page => page.evaluate(async () => {
  const names = (await caches.keys()).filter(name => name.startsWith('margin-app-'));
  return Promise.all(names.map(async name => ({ name, files: (await (await caches.open(name)).keys()).map(request => new URL(request.url).pathname) })));
});

function watchErrors(page) {
  const errors = [];
  page.on('pageerror', error => errors.push(`pageerror: ${error.message}`));
  // A page offline fails to reach the network by design; anything else is a fault.
  page.on('console', message => {
    if (message.type() === 'error' && !/ERR_INTERNET_DISCONNECTED|Failed to load resource/.test(message.text())) errors.push(`console: ${message.text()}`);
  });
  return errors;
}

test('after one visit Margin opens, imports and reads without a connection', async ({ browser }, testInfo) => {
  const { URL, listen, close } = await origin();
  const server = await listen(DIST);
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  const page = await context.newPage();
  const errors = watchErrors(page);

  await page.goto(URL);
  await page.waitForSelector('#paper h1');
  await controlled(page);
  check('the first visit is not cross-origin isolated: the service worker did not answer it', await page.evaluate(() => crossOriginIsolated) === false);
  const [saved] = await appCaches(page);
  const shell = ['/index.html', '/app.js', '/app.css', '/pdf.worker.min.mjs', '/manifest.webmanifest', '/icons/icon-192.png'];
  check('the first visit saves the app for offline use', saved && shell.every(file => saved.files.includes(file)), JSON.stringify(saved?.files));
  check('large files wait until they are used', saved && !saved.files.some(file => file.endsWith('.epub') || file.startsWith('/voice/')), JSON.stringify(saved?.files));

  // A starter book read once online is in the library from then on.
  await page.click('#libraryToggle');
  await page.waitForFunction(() => document.getElementById('storageStatus').textContent.includes('works offline'));
  check('the library says Margin works offline', true, await page.textContent('#storageStatus'));
  await page.locator('.book-open', { hasText: "Alice's Adventures in Wonderland" }).click();
  await page.waitForFunction(() => document.querySelector('#paper img')?.naturalWidth > 0);

  await context.setOffline(true);
  await page.reload();
  await page.waitForFunction(() => document.getElementById('bookname').textContent === "Alice's Adventures in Wonderland");
  await page.waitForFunction(() => document.querySelector('#paper img')?.naturalWidth > 0);
  check('offline, Margin opens on the last book', true);
  // What follows runs isolated, as Margin does from the second visit on.
  check('the service worker makes the page cross-origin isolated, for the voices’ threads', await page.evaluate(() => crossOriginIsolated));

  await page.setInputFiles('#file', path.join(FIXTURES, 'test-book.pdf'));
  await page.waitForSelector('#paper.pdf .textLayer span');
  check('offline, a PDF imports and renders', true);
  await page.setInputFiles('#file', path.join(FIXTURES, 'garden.epub'));
  await page.waitForFunction(() => document.getElementById('paper').textContent.includes('Every garden begins with patience'));
  check('offline, an EPUB imports', true);

  await page.click('#libraryToggle');
  await page.locator('.book-open', { hasText: 'The craft of readable code' }).click();
  await page.waitForSelector('#paper h1');
  await page.screenshot({ path: testInfo.outputPath('offline.png') });
  check('no errors while offline', errors.length === 0, errors.join(' | '));

  await context.setOffline(false);
  await context.close();
  await close(server);
});

test('a new version is offered, downloads only what changed, and takes over on reload', async ({ browser }, testInfo) => {
  const { URL, listen, close } = await origin();
  // Version 2: the same build with one stylesheet change, described as the build would.
  const v2 = testInfo.outputPath('v2');
  fs.cpSync(DIST, v2, { recursive: true });
  fs.appendFileSync(path.join(v2, 'app.css'), '\nbody{--margin-version:2}\n');
  const worker = fs.readFileSync(path.join(DIST, 'sw.js'), 'utf8');
  const version = worker.match(/var CACHE = `\$\{PREFIX\}\$\{"([0-9a-f]{16})"\}`/)?.[1];
  check('the build names its version in sw.js', version, worker.match(/var CACHE[^;]*;/)?.[0]);
  fs.writeFileSync(path.join(v2, 'sw.js'), worker
    .replace(/("app\.css": ")[0-9a-f]{16}"/, '$1aaaaaaaaaaaaaaaa"')
    .replace(`"${version}"`, '"bbbbbbbbbbbbbbbb"'));

  let server = await listen(DIST);
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  const page = await context.newPage();
  const errors = watchErrors(page);
  await page.goto(URL);
  await page.waitForSelector('#paper h1');
  await controlled(page);
  const [first] = await appCaches(page);
  await close(server);

  server = await listen(v2);
  const downloads = [];
  server.on('request', request => downloads.push(request.url));
  await page.evaluate(() => navigator.serviceWorker.getRegistration().then(registration => registration.update()));
  await page.waitForSelector('#updateBar:not([hidden])');
  check('the new version is offered', (await page.textContent('#updateBar')).includes('new version'));
  check('the open page stays on its version until the reader reloads', await page.evaluate(() => getComputedStyle(document.body).getPropertyValue('--margin-version')) === '');
  const fetched = downloads.filter(url => url !== '/sw.js');
  check('only the changed file is downloaded', JSON.stringify(fetched) === JSON.stringify(['/app.css']), JSON.stringify(fetched));

  await Promise.all([page.waitForEvent('load'), page.click('#updateNow')]);
  await page.waitForSelector('#paper h1');
  check('reloading brings the new version', await page.evaluate(() => getComputedStyle(document.body).getPropertyValue('--margin-version')) === '2');
  const after = await appCaches(page);
  check('the old version’s files are cleared', after.length === 1 && after[0].name === 'margin-app-bbbbbbbbbbbbbbbb' && after[0].name !== first.name, JSON.stringify(after.map(cache => cache.name)));
  check('no errors during the update', errors.length === 0, errors.join(' | '));
  await context.close();
  await close(server);
});

test('the browser can install Margin as an app', async ({ browser }) => {
  const { URL, listen, close } = await origin();
  const server = await listen(DIST);
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(URL);
  await page.waitForSelector('#paper h1');
  await controlled(page);
  const cdp = await context.newCDPSession(page);
  const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
  check('Chrome finds nothing stopping an install', installabilityErrors.length === 0, JSON.stringify(installabilityErrors));
  const manifest = await page.evaluate(async () => (await fetch('manifest.webmanifest')).json());
  for (const icon of manifest.icons) {
    const size = await page.evaluate(async src => {
      const image = new Image();
      image.src = src;
      await image.decode();
      return `${image.naturalWidth}x${image.naturalHeight}`;
    }, icon.src);
    check(`${icon.src} is ${icon.sizes}`, size === icon.sizes, size);
  }
  await context.close();
  await close(server);
});
