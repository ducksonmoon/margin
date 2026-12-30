/**
 * The Dictate drawer: talk, and Margin writes it down, in English or
 * Persian. Speech recognition runs on the device (TinyASR, see
 * dictation-models.js and dictation-worker.js), so nothing said leaves it.
 * The model is downloaded once, when the reader asks for it.
 *
 * The words appear as they are said, at the caret in the text box, where
 * they can be corrected, copied or shared. The text is kept between visits.
 */

import { $, toast } from './dom.js';
import { onDrawerClosed, openDrawer } from './drawers.js';
import { pauseReading } from './read-aloud.js';
import { preferences } from './storage.js';
import {
  DICTATION_CACHE, DICTATION_LANGUAGES, DOWNLOAD_SIZE, MODEL_FILES, Transcript,
  dictationLanguage, insertDictation, megabytes, modelUrl,
} from './dictation-models.js';

/** 'download' (the model is not on the device), 'downloading', 'loading', 'ready', 'starting', 'listening' or 'stopping'. */
let phase = 'download';
let worker = null;
/** Resolves once the worker has the model; rejects with its error. */
let ready = null;
/** The microphone while listening: `{ stream, context, node }`. */
let microphone = null;
/**
 * What is being dictated: `{ base, start, end, parts }`, the text before
 * dictation began, where the words go in it, and the recognitions heard
 * there, `{ id, transcript }`: one, and one more each time the reader
 * changes the language while talking.
 */
let recognition = null;
let lastId = 0;
let wakeLock = null;
let language = dictationLanguage(preferences.get('dictationLanguage'), navigator.languages ?? [navigator.language]);

const resource = path => new URL(path, import.meta.url);
const canDictate = () => Boolean(navigator.mediaDevices?.getUserMedia && globalThis.AudioWorkletNode && globalThis.DecompressionStream && globalThis.WebAssembly && globalThis.Worker);

function setStatus(message, { error = false } = {}) {
  const status = $('dictateStatus');
  status.textContent = message;
  status.classList.toggle('error', error);
}

function setPhase(next) {
  phase = next;
  const mic = $('dictateMic');
  const listening = phase === 'listening' || phase === 'stopping';
  mic.setAttribute('aria-pressed', String(listening));
  mic.disabled = ['downloading', 'loading', 'starting', 'stopping'].includes(phase);
  mic.querySelector('span').textContent = {
    download: `Download speech recognition (${megabytes(DOWNLOAD_SIZE)})`,
    downloading: 'Downloading…',
    loading: 'Getting ready…',
    ready: 'Start talking',
    starting: 'Starting…',
    listening: 'Stop',
    stopping: 'Stopping…',
  }[phase];
  document.body.classList.toggle('dictating', listening);
  $('dictateToggle').classList.toggle('on', listening);
  $('dictateText').readOnly = listening;
}

/** Whether the model was downloaded before, so starting needs no download. */
async function modelIsKept() {
  try {
    const cache = await caches.open(DICTATION_CACHE);
    return (await Promise.all(MODEL_FILES.map(file => cache.match(modelUrl(file))))).every(Boolean);
  } catch {
    return false;
  }
}

function startWorker() {
  worker = new Worker(resource('./dictate/worker.js'), { type: 'module' });
  let settle;
  ready = new Promise((resolve, reject) => { settle = { resolve, reject }; });
  ready.catch(() => {});
  worker.onmessage = ({ data: message }) => {
    if (message.type === 'progress') {
      setPhase('downloading');
      setStatus(`Downloading speech recognition: ${megabytes(message.loaded)} of ${megabytes(message.total)}.`);
    } else if (message.type === 'ready') {
      settle.resolve();
    } else if (message.type === 'events') {
      heard(message.id, message.events);
    } else if (message.type === 'stopped') {
      stopped();
    } else if (message.type === 'error') {
      failed(message);
      settle.reject(new Error(message.message));
    }
  };
  worker.onerror = event => {
    event.preventDefault();
    failed({ message: 'The speech engine stopped.' });
    settle.reject(new Error('The speech engine stopped.'));
  };
  worker.postMessage({ type: 'load' });
}

/** Loads the model (downloading it the first time); resolves once it is ready. */
function prepare() {
  if (!worker) startWorker();
  return ready;
}

function failed({ message, download }) {
  closeMicrophone();
  recognition = null;
  worker?.terminate();
  worker = null;
  ready = null;
  setPhase(download ? 'download' : 'ready');
  setStatus(download
    ? 'The download did not finish. Check the connection, then try again.'
    : `Dictation stopped: ${message}`, { error: true });
}

/** Why the microphone could not be opened, in words the reader can act on. */
function microphoneProblem(error) {
  if (!window.isSecureContext) return 'Dictation needs the page to be opened over https.';
  if (error?.name === 'NotAllowedError' || error?.name === 'SecurityError') {
    return 'Margin may not use the microphone. Allow it for this site in the browser’s settings, then try again.';
  }
  if (error?.name === 'NotFoundError' || error?.name === 'OverconstrainedError') return 'No microphone was found.';
  if (error?.name === 'NotReadableError') return 'The microphone is in use by another app.';
  return 'The microphone could not be opened.';
}

async function openMicrophone(context) {
  // The browser's own echo cancellation and noise suppression help in a room; TinyASR copes with both.
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
  try {
    await context.audioWorklet.addModule(resource('./dictate/microphone.js'));
    const source = context.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(context, 'margin-microphone');
    // Silent, but connected: some browsers only run a node that reaches the speakers.
    const mute = context.createGain();
    mute.gain.value = 0;
    source.connect(node).connect(mute).connect(context.destination);
    if (context.state !== 'running') await context.resume();
    return { stream, context, node };
  } catch (error) {
    for (const track of stream.getTracks()) track.stop();
    throw error;
  }
}

function closeMicrophone() {
  if (!microphone) return;
  microphone.node.port.onmessage = null;
  for (const track of microphone.stream.getTracks()) track.stop();
  microphone.context.close().catch(() => {});
  microphone = null;
  keepScreenOn(false);
}

const listeningStatus = () => setStatus(language === 'fa' ? 'Listening. Speak in Persian.' : 'Listening. Speak in English.');

/**
 * A recognition in the chosen language. The worker ends the one before
 * (sending its last words) and starts this one on the next piece of sound,
 * so nothing said in between is lost.
 */
function recognize() {
  const id = ++lastId;
  recognition.parts.push({ id, transcript: new Transcript() });
  worker.postMessage({ type: 'start', id, lang: language, light: lightDevice() });
}

/** A phone, a tablet or a computer with few cores, where the live words should cost less. */
const lightDevice = () => matchMedia('(pointer: coarse)').matches || (navigator.hardwareConcurrency || 1) <= 4;

/** Starts listening. Called from the button, so the audio context is made in the reader's tap, as Safari asks. */
async function start() {
  const context = new AudioContext();
  // iPhones start an audio context suspended unless it is resumed in the tap itself.
  context.resume().catch(() => {});
  pauseReading();
  setPhase(worker ? 'starting' : 'loading');
  setStatus(worker ? 'Starting…' : 'Getting the speech recognition ready…');
  // The browser asks for the microphone while the model loads.
  const opening = openMicrophone(context);
  opening.catch(() => {});
  let opened = null;
  try {
    await prepare();
    setPhase('starting');
    opened = await opening;
  } catch (error) {
    opening.then(({ stream }) => stream.getTracks().forEach(track => track.stop()), () => {});
    context.close().catch(() => {});
    // A failed download or engine has said so already.
    if (worker) {
      setPhase('ready');
      setStatus(microphoneProblem(error), { error: true });
    }
    return;
  }
  microphone = opened;
  // Closed while the browser asked for the microphone, or the engine failed meanwhile: it is not kept on.
  if ($('dictatePanel').hidden || !worker) {
    closeMicrophone();
    if (worker) setPhase('ready');
    return;
  }
  // The words go where the caret is, replacing a selection.
  const box = $('dictateText');
  const length = box.value.length;
  recognition = { base: box.value, start: Math.min(box.selectionStart ?? length, length), end: Math.min(box.selectionEnd ?? length, length), parts: [] };
  recognize();
  microphone.node.port.onmessage = ({ data: pcm }) => worker?.postMessage({ type: 'audio', pcm }, [pcm.buffer]);
  keepScreenOn(true);
  setPhase('listening');
  listeningStatus();
}

/** What has been heard so far, in every language spoken. */
const heardText = () => recognition.parts.map(part => part.transcript.text).filter(Boolean).join(' ');

/** Shows what has been heard so far, where the caret was when dictation started. */
function heard(id, events) {
  const part = recognition?.parts.find(candidate => candidate.id === id);
  if (!part) return;
  part.transcript.add(events);
  const { text, caret } = insertDictation(recognition.base, recognition.start, recognition.end, heardText());
  const box = $('dictateText');
  box.value = text;
  box.setSelectionRange(caret, caret);
  // Keep the newest words in view as the box fills.
  if (caret >= text.length - 1) box.scrollTop = box.scrollHeight;
  preferences.set('dictation', text);
}

/** Stops listening; the last words arrive before 'stopped'. */
function stop() {
  if (phase !== 'listening') return;
  closeMicrophone();
  setPhase('stopping');
  setStatus('Writing down the last words…');
  worker.postMessage({ type: 'stop' });
}

function stopped() {
  const said = recognition && heardText();
  recognition = null;
  setPhase('ready');
  setStatus(said ? 'Done. Correct the text if needed, then copy or share it.' : 'Nothing was heard. Check the microphone, then try again.');
}

/** Changes the language; while listening, the words go on in the new one. */
function chooseLanguage(code) {
  if (code === language) return;
  language = code;
  preferences.set('dictationLanguage', code);
  renderLanguages();
  if (phase !== 'listening') return;
  recognize();
  listeningStatus();
}

function renderLanguages() {
  for (const button of document.querySelectorAll('#dictateLanguages button')) {
    button.setAttribute('aria-pressed', String(button.dataset.lang === language));
  }
}

/** Keeps the screen on while listening: a phone that locks its screen stops the microphone. */
function keepScreenOn(on) {
  const held = wakeLock;
  wakeLock = null;
  held?.then(sentinel => sentinel?.release()).catch(() => {});
  if (on && navigator.wakeLock && document.visibilityState === 'visible') {
    wakeLock = navigator.wakeLock.request('screen').catch(() => null);
  }
}

async function copyText() {
  const text = $('dictateText').value;
  if (!text.trim()) return;
  try {
    await navigator.clipboard.writeText(text);
    toast('Copied.');
  } catch {
    $('dictateText').select();
    toast('Select the text and copy it.');
  }
}

async function shareText() {
  const text = $('dictateText').value;
  if (!text.trim()) return;
  try {
    await navigator.share({ text });
  } catch (error) {
    if (error.name !== 'AbortError') toast('Sharing did not work here. Copy the text instead.');
  }
}

let clearTimer = 0;

/** Clears the text on a second tap, so one stray tap does not lose it. */
function clearText() {
  const button = $('dictateClear');
  if (!$('dictateText').value) return;
  if (!clearTimer) {
    button.textContent = 'Tap again to clear';
    clearTimer = setTimeout(resetClear, 3000);
    return;
  }
  resetClear();
  $('dictateText').value = '';
  preferences.set('dictation', '');
  $('dictateText').focus();
}

function resetClear() {
  clearTimeout(clearTimer);
  clearTimer = 0;
  $('dictateClear').textContent = 'Clear';
}

export async function openDictation() {
  openDrawer('dictatePanel');
  if (phase !== 'download') return;
  if (!canDictate()) {
    $('dictateMic').disabled = true;
    setStatus('This browser cannot take dictation.', { error: true });
    return;
  }
  if (await modelIsKept()) {
    setPhase('ready');
    setStatus('Tap Start and talk. Your words appear as you speak.');
  } else {
    setStatus(`Dictation works on this device: what you say never leaves it. It needs a one-time download of ${megabytes(DOWNLOAD_SIZE)}.`);
  }
}

async function download() {
  setPhase('downloading');
  setStatus('Downloading speech recognition…');
  try {
    await prepare();
  } catch {
    return;
  }
  setPhase('ready');
  setStatus('Ready. Tap Start and talk. Your words appear as you speak.');
}

export function initDictation() {
  const box = $('dictateText');
  box.value = preferences.get('dictation') ?? '';
  box.addEventListener('input', () => preferences.set('dictation', box.value));
  $('dictateLanguages').innerHTML = DICTATION_LANGUAGES
    .map(({ code, name }) => `<button data-lang="${code}" lang="${code}" aria-pressed="false">${name}</button>`).join('');
  $('dictateLanguages').onclick = event => {
    const button = event.target.closest('button[data-lang]');
    if (button) chooseLanguage(button.dataset.lang);
  };
  renderLanguages();
  setPhase('download');
  $('dictateMic').onclick = () => {
    if (phase === 'download') download();
    else if (phase === 'ready') start();
    else if (phase === 'listening') stop();
  };
  $('dictateCopy').onclick = copyText;
  $('dictateShare').hidden = !navigator.share;
  $('dictateShare').onclick = shareText;
  $('dictateClear').onclick = clearText;
  $('dictateToggle').onclick = openDictation;
  // Listening ends when the drawer closes or the page is hidden: the microphone never stays on unseen.
  onDrawerClosed('dictatePanel', stop);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && stop());
}
