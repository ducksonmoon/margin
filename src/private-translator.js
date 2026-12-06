/**
 * Translation on the reader's device, with Bergamot, the engine Firefox
 * translates with, running as WebAssembly in a worker. The selected text
 * never leaves the browser, and once its model is downloaded translation
 * works offline.
 *
 * The engine is @browsermt/bergamot-translator, copied unmodified into
 * dist/translate/ (see build.cjs). Its worker runs one method per message,
 * `{ id, name, args }`, and answers `{ id, result }` or `{ id, error }`; the
 * methods used are initialize, loadTranslationModel, freeTranslationModel
 * and translate.
 *
 * A model's files (src/translation-models.js) are downloaded from beside the
 * app, uncompressed, checked against their size and SHA-256, and kept in the
 * browser's cache.
 */

import { FILE_TYPES, MODELS, deviceModel, downloadSize, servedPath } from './translation-models.js';

/** The browser cache that keeps downloaded models. */
export const MODEL_CACHE = 'margin-translation-models';

/** Models whose files are all downloaded to this browser, as 'en-fa'. */
export const downloaded = new Set();

/** Downloads under way, by model: `{ promise, loaded, listeners }`. */
const downloads = new Map();

/** Results for this session, keyed by language pair and text. */
const results = new Map();

export const canTranslatePrivately = () => typeof Worker !== 'undefined' && typeof WebAssembly === 'object'
  && typeof caches !== 'undefined' && typeof DecompressionStream !== 'undefined' && Boolean(globalThis.crypto?.subtle);

/** Thrown when a model this browser had kept has gone, for example cleared to free space. */
export class ModelMissing extends Error {}

// app.js and the models are side by side in dist/; see build.cjs.
const fileUrl = (key, type) => new URL(servedPath(key, MODELS[key][type]), import.meta.url).href;

// ------------------------------------------------------------------
// Downloads
// ------------------------------------------------------------------

const hex = buffer => [...new Uint8Array(buffer)].map(byte => byte.toString(16).padStart(2, '0')).join('');

/** Downloads a file, following its progress, and returns its bytes uncompressed. */
async function download(url, onProgress) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Download failed (${response.status})`);
  const reader = response.body.getReader();
  const chunks = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    onProgress(loaded);
  }
  const blob = new Blob(chunks);
  // A server may already have uncompressed it (Content-Encoding: gzip); gzip starts with 1f 8b.
  const start = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
  if (start[0] !== 0x1f || start[1] !== 0x8b) return blob.arrayBuffer();
  return new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

/** Downloads a model's files that are not in the cache, checking each before keeping it. */
function startDownload(key) {
  if (downloads.has(key)) return downloads.get(key);
  const job = { loaded: 0, listeners: new Set() };
  const byFile = {};
  const progress = (type, bytes) => {
    byFile[type] = bytes;
    job.loaded = Object.values(byFile).reduce((sum, value) => sum + value, 0);
    for (const listener of job.listeners) listener();
  };
  job.promise = (async () => {
    const cache = await caches.open(MODEL_CACHE);
    await Promise.all(FILE_TYPES.map(async type => {
      const file = MODELS[key][type];
      const url = fileUrl(key, type);
      if (await cache.match(url)) {
        progress(type, file.gzipSize);
        return;
      }
      const bytes = await download(url, loaded => progress(type, loaded));
      if (bytes.byteLength !== file.size || hex(await crypto.subtle.digest('SHA-256', bytes)) !== file.sha256) {
        throw new Error(`The ${key} ${type} file is not the one expected.`);
      }
      await cache.put(url, new Response(bytes, { headers: { 'Content-Type': 'application/octet-stream' } }));
    }));
    downloaded.add(key);
  })().finally(() => downloads.delete(key));
  downloads.set(key, job);
  return job;
}

/** True while the model `key` is downloading. */
export const isDownloading = key => downloads.has(key);

/**
 * Downloads a model's files that this browser has not kept, or joins the
 * download if it has started. `onProgress(loaded, total)` follows it.
 */
export async function downloadModel(key, onProgress) {
  const job = startDownload(key);
  const total = downloadSize(key);
  const listener = () => onProgress?.(job.loaded, total);
  job.listeners.add(listener);
  try {
    await job.promise;
  } finally {
    job.listeners.delete(listener);
  }
}

/** Finds which models this browser has kept from earlier visits. */
export async function findDownloadedModels() {
  try {
    const cache = await caches.open(MODEL_CACHE);
    await Promise.all(Object.keys(MODELS).map(async key => {
      const kept = await Promise.all(FILE_TYPES.map(type => cache.match(fileUrl(key, type))));
      if (kept.every(Boolean)) downloaded.add(key);
    }));
  } catch {
    // No cache (an insecure page or private browsing): nothing was kept.
  }
}

// ------------------------------------------------------------------
// The engine
// ------------------------------------------------------------------

/** The running worker: `{ worker, calls, ready }`. */
let engine = null;
let nextCall = 1;
/** Models loaded in the engine. */
const loaded = new Set();
/** Calls run one after another, so a model is loaded before text is translated with it. */
let queue = Promise.resolve();

function run(task) {
  const result = queue.then(task);
  queue = result.catch(() => {});
  return result;
}

function call(current, name, args, transfer = []) {
  return new Promise((resolve, reject) => {
    const id = nextCall++;
    current.calls.set(id, { resolve, reject });
    current.worker.postMessage({ id, name, args }, transfer);
  });
}

function startEngine() {
  // app.js and the engine are side by side in dist/; see build.cjs.
  const worker = new Worker(new URL('./translate/translator-worker.js', import.meta.url));
  const current = { worker, calls: new Map() };
  worker.onmessage = ({ data: { id, result, error } }) => {
    const pending = current.calls.get(id);
    if (!pending) return;
    current.calls.delete(id);
    if (error) pending.reject(new Error(error.message));
    else pending.resolve(result);
  };
  worker.onerror = event => {
    event.preventDefault?.();
    if (engine === current) {
      engine = null;
      loaded.clear();
    }
    for (const pending of current.calls.values()) pending.reject(new Error(`The translation engine failed: ${event.message}`));
    current.calls.clear();
  };
  current.ready = call(current, 'initialize', [{ cacheSize: 0, useNativeIntGemm: false }]);
  current.ready.catch(() => {
    if (engine === current) engine = null;
    worker.terminate();
  });
  engine = current;
  return current;
}

const languages = key => {
  const [from, to] = key.split('-');
  return { from, to };
};

/** Loads a model's files from the cache into the engine. */
async function loadModel(current, key) {
  const cache = await caches.open(MODEL_CACHE);
  const [model, shortlist, vocab] = await Promise.all(FILE_TYPES.map(async type => {
    const response = await cache.match(fileUrl(key, type));
    if (!response) {
      downloaded.delete(key);
      throw new ModelMissing(`The ${key} model is no longer in this browser.`);
    }
    return response.arrayBuffer();
  }));
  await call(current, 'loadTranslationModel', [languages(key), { model, shortlist, vocabs: [vocab] }], [model, shortlist, vocab]);
}

/**
 * Resolves with the translation of `text` from `source` into `target`, made
 * on this device. The model must be downloaded (see downloadModel).
 */
export function translatePrivately(text, source, target) {
  const key = deviceModel(source, target);
  if (!key) return Promise.reject(new Error(`No model translates ${source} into ${target}.`));
  const resultKey = `${key}|${text}`;
  if (results.has(resultKey)) return Promise.resolve(results.get(resultKey));

  return run(async () => {
    const current = engine ?? startEngine();
    await current.ready;
    // One model at a time: each holds about 20 MB of the engine's memory.
    for (const other of loaded) {
      if (other === key) continue;
      loaded.delete(other);
      await call(current, 'freeTranslationModel', [languages(other)]);
    }
    if (!loaded.has(key)) {
      await loadModel(current, key);
      loaded.add(key);
    }
    const [response] = await call(current, 'translate', [{ models: [languages(key)], texts: [{ text, html: false }] }]);
    const translation = response.target.text.trim();
    if (!translation) throw new Error('The engine returned no translation.');
    results.set(resultKey, translation);
    return translation;
  });
}
