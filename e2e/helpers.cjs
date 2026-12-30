/**
 * Shared by the browser tests: where things are, a local server, soft
 * checks, and stand-ins for the network services the app calls.
 */

const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { expect } = require('@playwright/test');
const { createServer } = require('../serve.cjs');

const ROOT = path.resolve(__dirname, '..');
/** The app as built from this checkout. */
const DIST = path.join(ROOT, 'dist');
/** Made by global-setup.cjs. */
const CACHE = path.join(ROOT, 'node_modules', '.cache', 'margin-e2e');
const FIXTURES = path.join(CACHE, 'fixtures');
/**
 * The original build (dist/ at this commit), to test that a library it made
 * still opens. Taken from git, so no copy is kept in the repository.
 */
const OLD_BUILD_COMMIT = 'aea5426db44ae11c69d68e3de77d7fa9dd7057ca';
const OLD_BUILD = path.join(CACHE, `build-${OLD_BUILD_COMMIT.slice(0, 7)}`, 'dist');
const VOICE_CACHE = path.join(CACHE, 'voices');
const DICTATION_CACHE = path.join(CACHE, 'dictation');

/**
 * Records one check without stopping the test, so a run reports every
 * failure at once. `detail` is shown with a failure.
 */
function check(name, ok, detail = '') {
  expect.soft(Boolean(ok), detail ? `${name} — ${detail}` : name).toBe(true);
}

async function freePort() {
  const probe = net.createServer();
  await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  await new Promise(resolve => probe.close(resolve));
  return port;
}

/**
 * One origin (a free port) that different builds can be served from in
 * turn, so they share the browser's storage: `{ URL, listen(root, before?), close(server) }`.
 * `before(request, response)`, if given, sees each request first, and
 * answers it itself by returning true.
 */
async function origin() {
  const port = await freePort();
  return {
    URL: `http://127.0.0.1:${port}/`,
    listen: (root, before) => new Promise(resolve => {
      const server = createServer(root);
      if (before) {
        const [serve] = server.listeners('request');
        server.removeAllListeners('request');
        server.on('request', (request, response) => before(request, response) || serve(request, response));
      }
      server.listen(port, '127.0.0.1', () => resolve(server));
    }),
    close: server => new Promise(resolve => {
      server.close(resolve);
      server.closeAllConnections?.();
    }),
  };
}

/**
 * Answers MyMemory translation requests with `translation`, so tests need no
 * network, and records each request's URL in the array it returns. Unless
 * `chooseOnline` is false, the reader starts with MyMemory chosen as the
 * service, so the offer to translate on the device does not appear.
 */
async function fakeTranslation(context, translation = 'خوش‌اقبالی', { chooseOnline = true } = {}) {
  const requests = [];
  if (chooseOnline) {
    await context.addInitScript(() => {
      if (!localStorage.getItem('margin-translation-service')) localStorage.setItem('margin-translation-service', 'online');
    });
  }
  await context.route(/^https:\/\/api\.mymemory\.translated\.net\//, route => {
    requests.push(route.request().url());
    return route.fulfill({
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({ responseStatus: 200, responseData: { translatedText: translation }, matches: [] }),
    });
  });
  return requests;
}

/**
 * Serves the downloads under `prefix` from a copy in `directory` after the
 * first run, so the tests download each model once (CI caches the copy).
 * Each file is kept under its path after `prefix`. Returns the URLs asked
 * for, copy or not.
 */
async function keepDownloads(context, prefix, directory) {
  const requests = [];
  await context.route(url => url.href.startsWith(prefix), async route => {
    const url = route.request().url();
    requests.push(url);
    const file = path.join(directory, ...url.slice(prefix.length).split('/').map(decodeURIComponent));
    const headers = { 'access-control-allow-origin': '*', 'content-type': 'application/octet-stream' };
    if (fs.existsSync(file)) {
      await route.fulfill({ status: 200, headers, body: fs.readFileSync(file) });
      return;
    }
    const response = await route.fetch();
    const body = await response.body();
    if (response.ok()) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(`${file}.part`, body);
      fs.renameSync(`${file}.part`, file);
    }
    await route.fulfill({ status: response.status(), headers, body });
  });
  return requests;
}

/** Natural-voice downloads, from a local copy after the first run. */
const keepVoiceDownloads = context => keepDownloads(context, 'https://huggingface.co/rhasspy/piper-voices/resolve/', VOICE_CACHE);

/** TinyASR's model downloads (dictation), from a local copy after the first run. */
const keepDictationDownloads = context => keepDownloads(context, 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/', DICTATION_CACHE);

module.exports = { CACHE, DIST, FIXTURES, OLD_BUILD, OLD_BUILD_COMMIT, ROOT, check, fakeTranslation, keepDictationDownloads, keepVoiceDownloads, origin };
