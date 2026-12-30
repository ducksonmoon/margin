/**
 * Dictation's worker: TinyASR's speech recognition (WebAssembly), away from
 * the page so listening never stalls it. The page sends the microphone's
 * audio; this sends back what TinyASR heard. build.cjs bundles it into
 * dist/dictate/worker.js, next to TinyASR's engine.
 *
 * Messages in:
 *   { type: 'load' }               start the engine and load the model, downloading it the first time
 *   { type: 'start', id, lang, light }
 *                                  a new recognition, in one language ('en' or 'fa'), ending the one before;
 *                                  `light` on a phone or a small computer, where live text needs to keep up
 *   { type: 'audio', pcm }         16 kHz mono Float32Array, in any size of piece
 *   { type: 'stop' }               finish the recognition
 * Messages out:
 *   { type: 'progress', loaded, total }   while downloading
 *   { type: 'ready' }                     loaded, after 'load'
 *   { type: 'events', id, events }        TinyASR's events for recognition `id` (see dictation-models.js's Transcript)
 *   { type: 'stopped' }                   after 'stop', once the last words are sent
 *   { type: 'error', message, download }  'download' when the model could not be downloaded
 */

import { DICTATION_CACHE, MODEL_FILES, modelUrl } from './dictation-models.js';

/** The engine's exports (TinyASR's C API, see its include/tinyasr.h), the loaded models, the running recognition. */
let engine = null;
let models = 0;
let session = 0;
/** The page's id for the running recognition. */
let sessionId = 0;
let loading = null;

const post = message => self.postMessage(message);
const bytes = () => new Uint8Array(engine.memory.buffer);

/** Copies `data` into the engine's memory: `[pointer, length]`, to free with release(). */
function put(data) {
  const pointer = engine.tinyasr_alloc(data.length);
  bytes().set(data, pointer);
  return [pointer, data.length];
}
const release = ([pointer, length]) => engine.tinyasr_dealloc(pointer, length);

/** A NUL-terminated UTF-8 string in the engine's memory. */
function read(pointer) {
  if (!pointer) return '';
  const memory = bytes();
  let end = pointer;
  while (memory[end]) end++;
  return new TextDecoder().decode(memory.subarray(pointer, end));
}

/** Calls `call(errorPointer, errorLength)`, which returns 0 on failure with the reason in the error buffer. */
function checked(call, failure) {
  const error = put(new Uint8Array(512));
  try {
    const result = call(...error);
    if (!result) throw new Error(read(error[0]) || failure);
    return result;
  } finally {
    release(error);
  }
}

/** WebAssembly's relaxed SIMD, tested with a function that uses it (from wasm-feature-detect). */
const RELAXED_SIMD = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 15, 1, 13, 0, 65, 1, 253, 15, 65, 2, 253, 15, 253, 128, 2, 11]);

async function startEngine() {
  const file = WebAssembly.validate(RELAXED_SIMD) ? 'tinyasr-relaxed.wasm' : 'tinyasr.wasm';
  const response = await fetch(new URL(file, import.meta.url));
  if (!response.ok) throw new Error(`The speech engine did not load (${response.status})`);
  const imports = { env: { now: () => performance.now() / 1000 } };
  const { instance } = await WebAssembly.instantiate(await response.arrayBuffer(), imports);
  return instance.exports;
}

const hex = buffer => [...new Uint8Array(buffer)].map(byte => byte.toString(16).padStart(2, '0')).join('');

/**
 * A model file, gzipped: from the dictation cache when it was downloaded
 * before, else downloaded, checked against its SHA-256 and kept.
 */
async function modelFile(file, onProgress) {
  const url = modelUrl(file);
  const cache = await globalThis.caches?.open(DICTATION_CACHE).catch(() => null);
  const cached = await cache?.match(url);
  if (cached) return cached.arrayBuffer();

  let data;
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const reader = response.body.getReader();
    const chunks = [];
    for (let loaded = 0; ;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded += value.length;
      onProgress(loaded);
    }
    data = await new Blob(chunks).arrayBuffer();
  } catch (error) {
    throw Object.assign(new Error(`The download failed: ${error.message}`), { download: true });
  }
  if (hex(await crypto.subtle.digest('SHA-256', data)) !== file.sha256) {
    throw Object.assign(new Error('The downloaded model was damaged.'), { download: true });
  }
  // A full disk or private browsing only means downloading again next time.
  await cache?.put(url, new Response(data, { headers: { 'Content-Length': String(data.byteLength) } })).catch(() => {});
  return data;
}

const gunzip = data => new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();

async function load() {
  const total = MODEL_FILES.reduce((sum, file) => sum + file.size, 0);
  const loaded = MODEL_FILES.map(() => 0);
  const [exports, ...files] = await Promise.all([
    startEngine(),
    ...MODEL_FILES.map((file, index) => modelFile(file, bytes => {
      loaded[index] = bytes;
      post({ type: 'progress', loaded: loaded.reduce((sum, part) => sum + part, 0), total });
    })),
  ]);
  engine = exports;
  const [recognizer, voiceActivity] = await Promise.all(files.map(gunzip));
  const asr = put(new Uint8Array(recognizer));
  const vad = put(new Uint8Array(voiceActivity));
  try {
    models = checked((error, length) => engine.tinyasr_load(asr[0], asr[1], vad[0], vad[1], error, length), 'The speech model did not load.');
  } finally {
    release(asr);
    release(vad);
  }
}

/** Sends TinyASR's events, a JSON array, if there are any. */
function send(json) {
  const events = JSON.parse(json || '[]');
  if (events.length) post({ type: 'events', id: sessionId, events });
}

function finish() {
  if (!session) return;
  send(read(engine.tinyasr_session_finish(session)));
  engine.tinyasr_session_free(session);
  session = 0;
}

function start(id, lang, light) {
  finish();
  sessionId = id;
  const code = put(new TextEncoder().encode(`${lang}\0`));
  try {
    // Beam 0 is the library's own width, for each sentence's final pass. TinyASR's low-CPU mode, when
    // `light`, updates the live words less often and more simply; the final words are as good.
    const newSession = (error, length) => engine.tinyasr_session_new(models, code[0], engine.tinyasr_clock(), 0, light ? 1 : 0, error, length);
    session = checked(newSession, 'Dictation could not start.');
  } finally {
    release(code);
  }
}

function hear(pcm) {
  if (!session) return;
  const pointer = engine.tinyasr_alloc(pcm.length * 4);
  try {
    new Float32Array(engine.memory.buffer, pointer, pcm.length).set(pcm);
    send(read(engine.tinyasr_session_push(session, pointer, pcm.length)));
  } finally {
    engine.tinyasr_dealloc(pointer, pcm.length * 4);
  }
}

self.onmessage = async ({ data: message }) => {
  try {
    if (message.type === 'load') {
      loading ??= load();
      await loading;
      post({ type: 'ready' });
    } else if (message.type === 'start') {
      await loading;
      start(message.id, message.lang, message.light);
    } else if (message.type === 'audio') {
      hear(message.pcm);
    } else if (message.type === 'stop') {
      finish();
      post({ type: 'stopped' });
    }
  } catch (error) {
    if (message.type === 'load') loading = null;
    post({ type: 'error', message: error.message || String(error), download: Boolean(error.download) });
  }
};
