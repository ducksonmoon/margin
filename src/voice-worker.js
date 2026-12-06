/**
 * The natural voices' engine, off the main thread so reading stays smooth:
 * it downloads a Piper voice model once and keeps it in the browser's
 * cache, turns each sentence into phonemes with eSpeak NG, and runs the
 * model with ONNX Runtime (WebAssembly) to make the audio.
 *
 * Messages in:
 *   { type: 'load', voice: { id, model, config } }   download if needed, then load
 *   { type: 'speak', job, voice, text, lang, rate }  make one sentence's audio
 *   { type: 'cancel' }                               drop sentences not started, without a reply
 * Messages out:
 *   { type: 'progress', voice, loaded, total }   while downloading
 *   { type: 'ready', voice } | { type: 'failed', voice, message }
 *   { type: 'audio', job, wav } | { type: 'error', job, message }
 */

import * as ort from 'onnxruntime-web/wasm';
import createPiperPhonemize from '@diffusionstudio/piper-wasm/build/piper_phonemize.js';
import { VOICE_CACHE } from './natural-voices.js';
import { phonemeIds, prepareText } from './piper-phonemes.js';

// Threads need a cross-origin isolated page, which GitHub Pages cannot serve.
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;

const post = (message, transfer) => self.postMessage(message, transfer ?? []);

// ------------------------------------------------------------------
// Phonemes
// ------------------------------------------------------------------

let phonemizer;

/** eSpeak NG, loaded once and run for each sentence: `(text, espeakVoice) => phonemes`. */
function loadPhonemizer() {
  phonemizer ??= (async () => {
    let lines = [];
    const module = await createPiperPhonemize({
      print: line => lines.push(line),
      printErr: () => {},
      locateFile: file => new URL(file, import.meta.url).href,
    });
    return (text, espeakVoice) => {
      lines = [];
      module.callMain(['-l', espeakVoice, '--input', JSON.stringify([{ text }]), '--espeak_data', '/espeak-ng-data']);
      return lines.flatMap(line => JSON.parse(line).phonemes);
    };
  })();
  return phonemizer;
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
    loadPhonemizer(),
  ]);
  const session = await ort.InferenceSession.create(weights, { executionProviders: ['wasm'] });
  const previous = voice;
  voice = { id, config: settings, session };
  await previous?.session.release();
  return voice;
}

// ------------------------------------------------------------------
// Speech
// ------------------------------------------------------------------

async function synthesize(text, lang, rate) {
  const phonemize = await loadPhonemizer();
  const { config, session } = voice;
  const ids = phonemeIds(phonemize(prepareText(text, lang), config.espeak.voice), config);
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

async function work() {
  if (working) return;
  working = true;
  while (jobs.length) {
    const job = jobs.shift();
    try {
      await loading;
      if (voice?.id !== job.voice) throw new Error('The voice changed.');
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
    loading = loading.then(() => loadVoice(data.voice)).then(
      () => post({ type: 'ready', voice: id }),
      error => {
        console.error('Natural voice failed to load:', error);
        post({ type: 'failed', voice: id, message: error?.message ?? String(error) });
      },
    );
  } else if (data.type === 'speak') {
    jobs.push(data);
    work();
  } else if (data.type === 'cancel') {
    jobs.length = 0;
  }
};
