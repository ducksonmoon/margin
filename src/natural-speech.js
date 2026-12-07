/**
 * The main thread's side of the natural voices: it starts the voice worker
 * when a natural voice is first used, asks it for each sentence's audio,
 * keeps the audio of recent sentences (so pausing, skipping back and
 * changing the text size replay at once), and knows which voices are
 * downloaded.
 *
 * If the worker fails, as an engine short of memory can on a phone, it is
 * started again: the voice reloads from the browser's cache and the
 * sentences it was making are asked for again. If the engine cannot start
 * on several threads, workers from then on use one.
 */

import { NATURAL_VOICES, VOICE_CACHE, voiceFiles } from './natural-voices.js';

/** Recent sentences' audio, by voice, speed and text. */
const AUDIO_KEPT = 40;
/** Restarts of a failing worker before giving up, counted until a sentence is made. */
const RESTARTS = 2;

let worker = null;
let nextJob = 1;
/** Sentences asked for and not answered: job → `{ key, message, entry, retried, resolve, reject }`. */
const jobs = new Map();
/** The job the worker is making now. A cancel lets it finish: it is often asked for again at once. */
let started = null;
/** The voice the worker was last asked to load: `{ voice, promise, ready, onProgress, resolve, reject }`. */
let loading = null;
let restarts = 0;
/** Set once the engine failed to start on several threads. */
let oneThread = false;
/** `key → Promise<object URL>`, oldest first. */
const audio = new Map();

/** Ids of the natural voices downloaded to this browser. */
export const downloaded = new Set();

export const canUseNaturalVoices = () => typeof Worker !== 'undefined' && typeof WebAssembly === 'object';

function voiceWorker() {
  if (!worker) {
    // app.js and the worker are side by side in dist/; see build.cjs.
    worker = new Worker(new URL('./voice/worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => receive(data);
    worker.onerror = event => {
      event.preventDefault?.();
      console.error('The voice worker failed:', event.message);
      restart(new Error('The voice worker failed.'), started);
    };
  }
  return worker;
}

/** Answers a sentence with an error, and forgets it so that asking again starts afresh. */
function drop(id, job, error) {
  jobs.delete(id);
  if (audio.get(job.key) === job.entry) audio.delete(job.key);
  job.reject(error);
}

/**
 * Replaces a failed worker: the voice is loaded again and the sentences
 * asked for again, except `culprit` if it already failed once. Gives up
 * after RESTARTS in a row.
 */
function restart(error, culprit) {
  worker?.terminate();
  worker = null;
  started = null;
  restarts += 1;
  const again = restarts <= RESTARTS;
  const load = loading;
  loading = null;
  if (load && again) loadVoice(load.voice, load.onProgress).then(load.resolve, load.reject);
  else load?.reject(error);
  for (const [id, job] of jobs) {
    if (!again || (id === culprit && job.retried)) {
      drop(id, job, error);
      continue;
    }
    if (id === culprit) job.retried = true;
    voiceWorker().postMessage(job.message);
  }
}

function receive(message) {
  if (message.type === 'progress' && loading?.voice.id === message.voice) {
    loading.onProgress?.(message.loaded, message.total);
  } else if (message.type === 'ready') {
    downloaded.add(message.voice);
    if (loading?.voice.id === message.voice) {
      loading.ready = true;
      loading.resolve();
    }
  } else if (message.type === 'failed' && loading?.voice.id === message.voice) {
    if (message.threads > 1 && !oneThread) {
      oneThread = true;
      restart(new Error(message.message), null);
      return;
    }
    loading.reject(new Error(message.message));
    loading = null;
  } else if (message.type === 'started') {
    started = message.job;
  } else if (message.type === 'audio' || message.type === 'error') {
    if (started === message.job) started = null;
    const job = jobs.get(message.job);
    // A cancelled sentence the worker had already started.
    if (!job) return;
    if (message.type === 'audio') {
      jobs.delete(message.job);
      restarts = 0;
      job.resolve(URL.createObjectURL(new Blob([message.wav], { type: 'audio/wav' })));
    } else if (loading && !job.retried) {
      // Its engine may be broken, out of memory say: start it afresh.
      console.error('A natural voice sentence failed:', message.message);
      restart(new Error(message.message), message.job);
    } else {
      drop(message.job, job, new Error(message.message));
    }
  }
}

/** True once `voice` is loaded and sentences can be spoken at once. */
export const isVoiceReady = voice => loading?.voice.id === voice.id && loading.ready;

/**
 * Loads a voice in the worker, downloading it first if this browser has not
 * kept it. `onProgress(loaded, total)` follows the download.
 */
export function loadVoice(voice, onProgress) {
  if (loading?.voice.id === voice.id) {
    loading.onProgress = onProgress;
    return loading.promise;
  }
  const load = { voice, ready: false, onProgress };
  load.promise = new Promise((resolve, reject) => Object.assign(load, { resolve, reject }));
  load.promise.catch(() => {});
  loading = load;
  voiceWorker().postMessage({ type: 'load', voice: { id: voice.id, ...voiceFiles(voice) }, ...(oneThread && { threads: 1 }) });
  return load.promise;
}

/** An object URL of the sentence's audio, from those kept or made by the worker. */
export function sentenceAudio(voice, text, lang, rate) {
  const key = `${voice.id}|${rate}|${text}`;
  let entry = audio.get(key);
  if (entry) {
    // Most recently used last.
    audio.delete(key);
    audio.set(key, entry);
    return entry;
  }
  const job = nextJob++;
  const message = { type: 'speak', job, voice: voice.id, text, lang, rate };
  entry = new Promise((resolve, reject) => jobs.set(job, { key, message, resolve, reject }));
  jobs.get(job).entry = entry;
  // A cancelled or failed sentence is asked for again next time.
  entry.catch(() => audio.get(key) === entry && audio.delete(key));
  audio.set(key, entry);
  while (audio.size > AUDIO_KEPT) {
    const [oldest, request] = audio.entries().next().value;
    audio.delete(oldest);
    request.then(url => URL.revokeObjectURL(url), () => {});
  }
  voiceWorker().postMessage(message);
  return entry;
}

/**
 * Drops every sentence not started yet, so the next ones are made first.
 * Their promises reject with "canceled" and leave the kept audio, so asking
 * again starts afresh rather than waiting on a dropped sentence. The one
 * being made finishes and is kept.
 */
export function cancelSentences() {
  if (!worker) return;
  for (const [id, job] of jobs) {
    if (id !== started) drop(id, job, new Error('canceled'));
  }
  worker.postMessage({ type: 'cancel' });
}

/**
 * Stops the worker, giving back the memory its engine holds (a few hundred
 * MB). The voice loads again from the browser's cache when next used.
 * Returns false, doing nothing, while a voice is still downloading or loading.
 */
export function releaseVoices() {
  if (!worker) return true;
  if (loading && !loading.ready) return false;
  worker.terminate();
  worker = null;
  started = null;
  loading = null;
  for (const [id, job] of jobs) drop(id, job, new Error('canceled'));
  return true;
}

/** Finds which natural voices this browser has kept from earlier visits. */
export async function findDownloadedVoices() {
  try {
    const cache = await caches.open(VOICE_CACHE);
    await Promise.all(NATURAL_VOICES.map(async voice => {
      if (await cache.match(voiceFiles(voice).model)) downloaded.add(voice.id);
    }));
  } catch {
    // No cache (an insecure page or private browsing): nothing was kept.
  }
}
