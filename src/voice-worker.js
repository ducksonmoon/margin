/**
 * The natural voices' engine, off the main thread so reading stays smooth:
 * it downloads a Piper voice model once and keeps it in the browser's
 * cache, turns each sentence into phonemes with eSpeak NG, and runs the
 * model with ONNX Runtime (WebAssembly) to make the audio.
 *
 * The model runs on several threads when the page is cross-origin isolated,
 * which the service worker makes it (see sw.js): about three times faster
 * on four cores.
 *
 * Messages in:
 *   { type: 'load', voice: { id, model, config }, threads? }
 *                                                    download if needed, then load;
 *                                                    `threads` caps the engine's (first load only)
 *   { type: 'speak', job, voice, text, lang, rate }  make one sentence's audio
 *   { type: 'cancel' }                               drop sentences not started, without a reply
 * Messages out:
 *   { type: 'progress', voice, loaded, total }   while downloading
 *   { type: 'ready', voice, threads }
 *   { type: 'failed', voice, message, threads }   `threads` set if the engine itself failed
 *   { type: 'started', job }                    a sentence is being made
 *   { type: 'audio', job, wav } | { type: 'error', job, message }
 */

import * as ort from 'onnxruntime-web/wasm';
import createPiperPhonemize from '@diffusionstudio/piper-wasm/build/piper_phonemize.js';
import { VOICE_CACHE } from './natural-voices.js';
import { phonemeIds, prepareText } from './piper-phonemes.js';

// Every core up to four: on four cores a sentence takes 0.19 of its length
// to make on one thread, 0.10 on two, 0.075 on three and 0.06 on four, and
// the page has little else to do while reading. Read when the first model
// loads.
const threadsAllowed = self.crossOriginIsolated && typeof SharedArrayBuffer === 'function';
ort.env.wasm.numThreads = threadsAllowed ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;

const post = (message, transfer) => self.postMessage(message, transfer ?? []);

// ------------------------------------------------------------------
// The engine's threads
// ------------------------------------------------------------------

/** A thread that has not answered this long after its first message is taken to have failed. */
const THREAD_START_MS = 15_000;

/** Rejects if one of the engine's threads fails to start: the engine would wait for it forever. */
let threadFailed;
const threadFailure = new Promise((resolve, reject) => { threadFailed = reject; });
threadFailure.catch(() => {});

/**
 * ONNX Runtime's threads are module workers (named em-pthread) that it
 * starts all at once from one URL. Safari can fail to start module workers
 * loaded together through a service worker that adds headers, as Margin's
 * does (WebKit bug 322883), and the engine then waits for them forever. So
 * each thread gets a URL of its own and starts once the one before has
 * answered, a few milliseconds later. A thread that fails to start, or
 * does not answer, fails the engine's start instead (see loadVoice).
 *
 * The engine uses only `onmessage`, `onerror`, `postMessage` and
 * `terminate` on a thread, so a stand-in object starts the real worker in
 * its turn and passes those on.
 */
const NativeWorker = self.Worker;
let threadNumber = 0;
let threadTurn = Promise.resolve();

function threadInTurn(url, options) {
  const thread = {
    onmessage: null,
    onerror: null,
    postMessage(...message) {
      if (!worker) {
        queued.push(message);
        return;
      }
      waitForAnswer();
      worker.postMessage(...message);
    },
    terminate() {
      terminated = true;
      clearTimeout(timer);
      worker?.terminate();
    },
  };
  const queued = [];
  let worker = null;
  let terminated = false;
  let answered = false;
  let timer;
  let started;
  const fail = error => {
    clearTimeout(timer);
    started?.();
    threadFailed(error);
  };
  function waitForAnswer() {
    if (answered || timer) return;
    timer = setTimeout(() => fail(new Error('A thread of the voice engine did not start.')), THREAD_START_MS);
  }
  const address = new URL(url);
  address.searchParams.set('thread', ++threadNumber);
  threadTurn = threadTurn.then(() => new Promise(resolve => {
    started = resolve;
    if (terminated) return resolve();
    worker = new NativeWorker(address, options);
    worker.onmessage = event => {
      answered = true;
      clearTimeout(timer);
      resolve();
      thread.onmessage?.(event);
    };
    worker.onerror = event => {
      if (answered) return thread.onerror?.(event);
      // The engine would throw this away and wait on.
      event.preventDefault();
      fail(new Error('A thread of the voice engine failed to start.'));
    };
    for (const message of queued) thread.postMessage(...message);
    queued.length = 0;
  }));
  return thread;
}

if (NativeWorker) {
  self.Worker = function Worker(url, options) {
    return options?.name === 'em-pthread' ? threadInTurn(url, options) : new NativeWorker(url, options);
  };
}

// ------------------------------------------------------------------
// Phonemes
// ------------------------------------------------------------------

/**
 * eSpeak NG leaks memory on every sentence it reads, inside a fixed 16 MB:
 * after about 70 long sentences (fewer in Persian) it aborts or corrupts its
 * memory, which can crash the page. So a fresh one takes over every
 * PHONEMIZER_SENTENCES sentences. It reuses the compiled code and the data,
 * and starts in about 20 ms.
 */
const PHONEMIZER_SENTENCES = 20;

/** eSpeak's compiled code and data, fetched once: `[WebAssembly.Module, ArrayBuffer]`. */
let phonemizerFiles = null;
/** The eSpeak in use: a promise of `{ phonemize(text, espeakVoice), worn() }`. */
let phonemizer = null;

function loadPhonemizerFiles() {
  const fetched = file => fetch(new URL(file, import.meta.url)).then(response => {
    if (!response.ok) throw new Error(`Download failed (${response.status})`);
    return response.arrayBuffer();
  });
  phonemizerFiles ??= Promise.all([fetched('piper_phonemize.wasm').then(bytes => WebAssembly.compile(bytes)), fetched('piper_phonemize.data')]);
  phonemizerFiles.catch(() => { phonemizerFiles = null; });
  return phonemizerFiles;
}

async function startPhonemizer() {
  const [code, data] = await loadPhonemizerFiles();
  let lines = [];
  let fail;
  const failed = new Promise((resolve, reject) => { fail = reject; });
  const module = await Promise.race([failed, createPiperPhonemize({
    print: line => lines.push(line),
    printErr: () => {},
    locateFile: file => new URL(file, import.meta.url).href,
    instantiateWasm(imports, receive) {
      WebAssembly.instantiate(code, imports).then(instance => receive(instance, code), fail);
      return {};
    },
    // Each eSpeak copies the data into its own files.
    getPreloadedPackage: () => data.slice(0),
  })]);
  let sentences = 0;
  return {
    worn: () => sentences >= PHONEMIZER_SENTENCES,
    phonemize(text, espeakVoice) {
      sentences += 1;
      lines = [];
      module.callMain(['-l', espeakVoice, '--input', JSON.stringify([{ text }]), '--espeak_data', '/espeak-ng-data']);
      return lines.flatMap(line => JSON.parse(line).phonemes);
    },
  };
}

/** The phonemes of `text`, from an eSpeak that is not worn out; one that fails is replaced once. */
async function phonemize(text, espeakVoice) {
  let failure;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      phonemizer ??= startPhonemizer();
      if ((await phonemizer).worn()) phonemizer = startPhonemizer();
      return (await phonemizer).phonemize(text, espeakVoice);
    } catch (error) {
      console.warn('eSpeak failed and is replaced:', error?.message ?? error);
      phonemizer = null;
      failure = error;
    }
  }
  throw failure;
}

// ------------------------------------------------------------------
// Voices
// ------------------------------------------------------------------

/** The loaded voice: `{ id, config, session }`. */
let voice = null;
/** The voice being loaded, which sentences wait for. Loads run in the order asked. */
let loading = Promise.resolve();

/** Fetches a file, from the voice cache when it was downloaded before. */
async function fetchOnce(url, onProgress) {
  const cache = await globalThis.caches?.open(VOICE_CACHE).catch(() => null);
  const cached = await cache?.match(url);
  if (cached) return cached.arrayBuffer();

  const response = await fetch(url);
  if (!response.ok) throw new Error(`Download failed (${response.status})`);
  const total = Number(response.headers.get('Content-Length')) || 0;
  const reader = response.body.getReader();
  const chunks = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    onProgress?.(loaded, total);
  }
  const blob = new Blob(chunks);
  // A full disk or private browsing only means downloading again next time.
  await cache?.put(url, new Response(blob, { headers: { 'Content-Length': String(blob.size) } })).catch(() => {});
  return blob.arrayBuffer();
}

async function loadVoice({ id, model, config }) {
  if (voice?.id === id) return voice;
  const [settings, weights] = await Promise.all([
    fetchOnce(config).then(buffer => JSON.parse(new TextDecoder().decode(buffer))),
    fetchOnce(model, (loaded, total) => post({ type: 'progress', voice: id, loaded, total })),
    phonemizer ??= startPhonemizer(),
  ]);
  let session;
  try {
    session = await Promise.race([ort.InferenceSession.create(weights, { executionProviders: ['wasm'] }), threadFailure]);
  } catch (error) {
    throw Object.assign(error instanceof Error ? error : new Error(String(error)), { threads: ort.env.wasm.numThreads });
  }
  const previous = voice;
  voice = { id, config: settings, session };
  await previous?.session.release();
  return voice;
}

// ------------------------------------------------------------------
// Speech
// ------------------------------------------------------------------

async function synthesize(text, lang, rate) {
  const { config, session } = voice;
  const ids = phonemeIds(await phonemize(prepareText(text, lang), config.espeak.voice), config);
  const { noise_scale: noise, length_scale: length = 1, noise_w: noiseWidth } = config.inference;
  const feeds = {
    input: new ort.Tensor('int64', BigInt64Array.from(ids, BigInt), [1, ids.length]),
    input_lengths: new ort.Tensor('int64', BigInt64Array.of(BigInt(ids.length)), [1]),
    // A shorter length is faster speech, with the voice's own pitch.
    scales: new ort.Tensor('float32', Float32Array.of(noise, length / rate, noiseWidth), [3]),
  };
  if (config.num_speakers > 1) feeds.sid = new ort.Tensor('int64', BigInt64Array.of(0n), [1]);
  const { output } = await session.run(feeds);
  return toWav(output.data, config.audio.sample_rate);
}

/** 16-bit mono WAV, which every browser plays. */
function toWav(samples, sampleRate) {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const text = (offset, value) => [...value].forEach((char, i) => view.setUint8(offset + i, char.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((sample, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, sample)) * 0x7fff, true));
  return view.buffer;
}

/** Sentences waiting to be spoken, made one at a time: the model runs one at a time. */
const jobs = [];
let working = false;

/**
 * Waits for the messages already sent to be read. Making a sentence never
 * yields to them, so without this a cancel, or the sentence now wanted,
 * would wait until every sentence queued before it was made.
 */
const readMessages = () => new Promise(resolve => setTimeout(resolve, 0));

async function work() {
  if (working) return;
  working = true;
  while (jobs.length) {
    await readMessages();
    const job = jobs.shift();
    if (!job) break;
    try {
      await loading;
      if (voice?.id !== job.voice) throw new Error('The voice changed.');
      post({ type: 'started', job: job.job });
      const wav = await synthesize(job.text, job.lang, job.rate);
      post({ type: 'audio', job: job.job, wav }, [wav]);
    } catch (error) {
      post({ type: 'error', job: job.job, message: error?.message ?? String(error) });
    }
  }
  working = false;
}

self.onmessage = ({ data }) => {
  if (data.type === 'load') {
    const id = data.voice.id;
    if (data.threads) ort.env.wasm.numThreads = Math.min(ort.env.wasm.numThreads, data.threads);
    loading = loading.then(() => loadVoice(data.voice)).then(
      () => post({ type: 'ready', voice: id, threads: ort.env.wasm.numThreads }),
      error => {
        console.error('Natural voice failed to load:', error);
        post({ type: 'failed', voice: id, message: error?.message ?? String(error), threads: error?.threads });
      },
    );
  } else if (data.type === 'speak') {
    jobs.push(data);
    work();
  } else if (data.type === 'cancel') {
    jobs.length = 0;
  }
};
