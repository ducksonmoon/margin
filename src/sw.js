/**
 * Margin's service worker: keeps the app on the device, so it opens and
 * works without a connection.
 *
 * The build lists every file it writes with a hash of its content (FILES),
 * marks the ones that make up the app itself (SHELL), and names the version
 * after all of them (VERSION). Installing a version saves the shell in a
 * cache of that name, taking unchanged files from the previous version's
 * cache instead of downloading them again. Other files, such as PDF.js's
 * fonts, the speech, dictation and translation engines and the starter
 * books, are saved the first time they are used.
 *
 * Files are answered from the cache first. Only this site's own files are
 * handled; MyMemory, voice, dictation and translation model downloads and
 * everything else go to the network untouched, and their caches are left
 * alone.
 *
 * Every file it answers with says the page is cross-origin isolated (see
 * ISOLATION), which GitHub Pages cannot say itself: that is what lets the
 * natural voices use several cores.
 *
 * The first version takes over at once. A later one waits until the reader
 * chooses to reload (the page offers it), so an open page never mixes files
 * from two versions.
 */

/* global FILES, SHELL, VERSION -- defined by the build */

const PREFIX = 'margin-app-';
const CACHE = `${PREFIX}${VERSION}`;
const HASH_HEADER = 'X-Margin-Hash';

/**
 * A page and its workers sent with these are cross-origin isolated, and may
 * run WebAssembly threads (the natural voices' engine). They are added as
 * files are answered, not saved with them, so the first visit, which the
 * service worker does not answer yet, stays single-threaded until the next.
 * Margin loads only its own files; the other sites it reaches (MyMemory, the
 * voice, dictation and translation downloads) are asked with CORS, which
 * isolation allows.
 */
const ISOLATION = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' };

const scope = new URL(self.registration.scope);
const urlOf = path => new URL(path, scope).href;
const pathOf = url => url.pathname.slice(scope.pathname.length);

/** A copy of `response` marked with the hash of its file, so a later version can tell whether it changed. */
async function marked(response, hash) {
  const headers = new Headers(response.headers);
  headers.set(HASH_HEADER, hash);
  return new Response(await response.blob(), { status: response.status, statusText: response.statusText, headers });
}

/** The file's saved copy from an earlier version, if it has not changed since. */
async function earlierCopy(path) {
  for (const name of await caches.keys()) {
    if (!name.startsWith(PREFIX) || name === CACHE) continue;
    const response = await (await caches.open(name)).match(urlOf(path));
    if (response?.headers.get(HASH_HEADER) === FILES[path]) return response;
  }
  return undefined;
}

/** Saves a file of this version, downloading it only if no earlier version has it. */
async function save(cache, path) {
  const existing = await cache.match(urlOf(path));
  if (existing?.headers.get(HASH_HEADER) === FILES[path]) return;
  const earlier = await earlierCopy(path);
  if (earlier) {
    await cache.put(urlOf(path), earlier);
    return;
  }
  // Past the browser's HTTP cache, which could hold the previous version's file.
  const response = await fetch(urlOf(path), { cache: 'reload' });
  if (!response.ok) throw new Error(`Could not save ${path}: HTTP ${response.status}`);
  await cache.put(urlOf(path), await marked(response, FILES[path]));
}

/** Brings over files saved on first use that this version did not change. */
async function keepSavedFiles(cache) {
  for (const name of await caches.keys()) {
    if (!name.startsWith(PREFIX) || name === CACHE) continue;
    const earlier = await caches.open(name);
    for (const request of await earlier.keys()) {
      const path = pathOf(new URL(request.url));
      if (SHELL.includes(path) || !Object.hasOwn(FILES, path)) continue;
      const response = await earlier.match(request);
      if (response.headers.get(HASH_HEADER) === FILES[path]) await cache.put(request, response);
    }
  }
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    for (const path of SHELL) await save(cache, path);
    await keepSavedFiles(cache);
    // Nothing to keep consistent with on a first visit.
    if (!self.registration.active) await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith(PREFIX) && name !== CACHE) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  if (event.data?.type === 'update') self.skipWaiting();
});

/** `response` with the ISOLATION headers. */
function isolated(response) {
  // An opaque or failed response cannot be copied, and is no page or worker.
  if (response.status === 0) return response;
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(ISOLATION)) headers.set(name, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

/** A file from the cache, or from the network, saved for next time. */
async function respond(event, path) {
  const cache = await caches.open(CACHE);
  const saved = await cache.match(urlOf(path));
  if (saved) return isolated(saved);
  const response = await fetch(event.request);
  if (response.status === 200) {
    event.waitUntil(marked(response.clone(), FILES[path]).then(copy => cache.put(urlOf(path), copy)).catch(() => {}));
  }
  return isolated(response);
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  let path = pathOf(url);
  if (request.mode === 'navigate' && (path === '' || path === 'index.html')) path = 'index.html';
  if (!Object.hasOwn(FILES, path)) return;
  event.respondWith(respond(event, path));
});
