/**
 * The main thread's side of the natural voices: it starts the voice worker
 * when a natural voice is first used, asks it for each sentence's audio,
 * keeps the audio of recent sentences (so pausing, skipping back and
 * changing the text size replay at once), and knows which voices are
 * downloaded.
 */

import { NATURAL_VOICES, VOICE_CACHE, voiceFiles } from './natural-voices.js';

/** Recent sentences' audio, by voice, speed and text. */
const AUDIO_KEPT = 40;

let worker = null;
let nextJob = 1;
/** Sentences asked for and not answered: job → `{ key, entry, resolve, reject }`. */
const jobs = new Map();
/** The voice the worker was last asked to load: `{ id, promise, ready, onProgress }`. */
let loading = null;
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
      worker = null;
      loading?.reject(new Error('The voice worker failed.'));
      loading = null;
      for (const job of jobs.values()) job.reject(new Error('The voice worker failed.'));
      jobs.clear();
    };
  }
  return worker;
}

function receive(message) {
  if (message.type === 'progress' && loading?.id === message.voice) {
    loading.onProgress?.(message.loaded, message.total);
  } else if (message.type === 'ready') {
    downloaded.add(message.voice);
    if (loading?.id === message.voice) {
      loading.ready = true;
      loading.resolve();
    }
  } else if (message.type === 'failed' && loading?.id === message.voice) {
    loading.reject(new Error(message.message));
    loading = null;
  } else if (message.type === 'audio' || message.type === 'error') {
    const job = jobs.get(message.job);
    // A cancelled sentence the worker had already started.
    if (!job) return;
    jobs.delete(message.job);
    if (message.type === 'audio') job.resolve(URL.createObjectURL(new Blob([message.wav], { type: 'audio/wav' })));
    else job.reject(new Error(message.message));
  }
}

/** True once `voice` is loaded and sentences can be spoken at once. */
export const isVoiceReady = voice => loading?.id === voice.id && loading.ready;

/**
 * Loads a voice in the worker, downloading it first if this browser has not
 * kept it. `onProgress(loaded, total)` follows the download.
 */
export function loadVoice(voice, onProgress) {
  if (loading?.id === voice.id) {
    loading.onProgress = onProgress;
    return loading.promise;
  }
  const load = { id: voice.id, ready: false, onProgress };
  load.promise = new Promise((resolve, reject) => Object.assign(load, { resolve, reject }));
  load.promise.catch(() => {});
  loading = load;
  voiceWorker().postMessage({ type: 'load', voice: { id: voice.id, ...voiceFiles(voice) } });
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
  entry = new Promise((resolve, reject) => jobs.set(job, { key, resolve, reject }));
  jobs.get(job).entry = entry;
  // A cancelled or failed sentence is asked for again next time.
  entry.catch(() => audio.get(key) === entry && audio.delete(key));
  audio.set(key, entry);
  while (audio.size > AUDIO_KEPT) {
    const [oldest, request] = audio.entries().next().value;
    audio.delete(oldest);
    request.then(url => URL.revokeObjectURL(url), () => {});
  }
  voiceWorker().postMessage({ type: 'speak', job, voice: voice.id, text, lang, rate });
  return entry;
}

/**
 * Drops every sentence not made yet, so the next ones are made first. Their
 * promises reject with "canceled" and leave the kept audio, so asking again
 * starts afresh rather than waiting on a dropped sentence.
 */
export function cancelSentences() {
  if (!worker) return;
  for (const job of jobs.values()) {
    if (audio.get(job.key) === job.entry) audio.delete(job.key);
    job.reject(new Error('canceled'));
  }
  jobs.clear();
  worker.postMessage({ type: 'cancel' });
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
