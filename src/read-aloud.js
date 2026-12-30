/**
 * Read aloud: the open book is read sentence by sentence. The sentence being
 * spoken is highlighted and kept in view, and pages turn on their own at the
 * end of each page.
 *
 * Two kinds of voice can read. The device's own voices come from the
 * browser's speech synthesis; the most natural one for the book's language
 * is picked: neural "Natural" voices in Edge, Google voices in Chrome, Siri,
 * Premium and Enhanced voices on Apple devices. Natural voices are Piper
 * models that run in the browser (natural-voices.js): the reader chooses
 * one where the device's voices sound robotic or it has none for the book's
 * language, and it downloads once. The voice for each language and the
 * speed are remembered.
 */

import { guessLanguage } from './direction.js';
import { $, toast } from './dom.js';
import { textRoot } from './highlights.js';
import {
  canUseNaturalVoices,
  cancelSentences,
  downloaded,
  findDownloadedVoices,
  isVoiceReady,
  loadVoice,
  releaseVoices,
  sentenceAudio,
} from './natural-speech.js';
import { NATURAL_PREFIX, chooseVoice, formatSize, naturalVoicesFor } from './natural-voices.js';
import { goToPage, onPageRendered } from './reader.js';
import { baseLanguage, readableSentences, soundsNatural, voicesFor } from './read-aloud-text.js';
import { closeSelection, isSelectionActive } from './selection.js';
import { state } from './state.js';
import { preferences } from './storage.js';

const HIGHLIGHT_NAME = 'reading';
/** Sentences queued behind the one being spoken, so speech flows without waiting on the page. */
const LOOKAHEAD = 2;
const RATES = [0.8, 1, 1.2, 1.4, 1.6, 2];
const PLAY_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.5v11l9-5.5z"/></svg>';
const PAUSE_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.5h3v11H4zM9 2.5h3v11H9z"/></svg>';
/** An empty sound, played on the reader's tap so phones allow the audio that follows later. */
const SILENCE = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAIlYAAESsAAACABAAZGF0YQAAAAA=';
/** Waiting longer than this for a natural voice's next sentence says "Preparing…". */
const SLOW_MS = 400;
/** After the player closes, a natural voice's engine is let go this much later, giving its memory back. */
const RELEASE_MS = 2 * 60 * 1000;

const synth = globalThis.speechSynthesis;
const hasSystemSpeech = () => Boolean(synth && globalThis.SpeechSynthesisUtterance);
export const canReadAloud = () => hasSystemSpeech() || canUseNaturalVoices();

/**
 * The open reading session, or null while the player is closed:
 * `{ book, page, lang, sentences, index, playing, queued, voice, ... }`, where
 * voice is `{ system }`, `{ natural }`, or null until the reader chooses one.
 */
let session = null;
/** Changes whenever speech is cancelled, so late events from cancelled speech are ignored. */
let speechToken = 0;
/** Plays the natural voices' audio; one element, so phones that allowed it once keep allowing it. */
let audio = null;
const audioElement = () => (audio ??= new Audio());
let releaseTimer = 0;
/** The screen wake lock held while reading: a promise of its sentinel, or null. */
let wakeLock = null;

// ------------------------------------------------------------------
// Voice, speed and language
// ------------------------------------------------------------------

const voiceKey = lang => `voice-${baseLanguage(lang) || 'en'}`;

/** The reader's choice for a language. Before natural voices, one choice ("voice") served every language. */
const savedVoice = lang => preferences.get(voiceKey(lang)) ?? preferences.get('voice');

const allSystemVoices = () => (hasSystemSpeech() ? synth.getVoices() : []);
const naturalVoicesOffered = lang => (canUseNaturalVoices() ? naturalVoicesFor(lang) : []);

/**
 * The voice to read with (see chooseVoice). Where no voice fits and no
 * natural voice speaks the language, the browser's default voice is tried.
 */
function pickVoice(lang) {
  const all = allSystemVoices();
  const saved = savedVoice(lang);
  const choice = chooseVoice({
    lang,
    saved: canUseNaturalVoices() || !saved?.startsWith(NATURAL_PREFIX) ? saved : null,
    systemVoices: voicesFor(lang, all),
    allVoices: all,
    downloaded,
    soundsNatural,
  });
  if (choice || naturalVoicesOffered(lang).length || !hasSystemSpeech()) return choice;
  return { system: undefined };
}

function chosenRate() {
  const rate = Number(preferences.get('rate'));
  return RATES.includes(rate) ? rate : 1;
}

/**
 * The language the book is shown in (see direction.js), or for a PDF a
 * guess from the page's script: Persian, Arabic, Urdu or Hebrew, else the
 * page's own language.
 */
function bookLanguage() {
  return state.lang
    || guessLanguage(textRoot().textContent.slice(0, 3000))
    || document.documentElement.lang
    || 'en';
}

// ------------------------------------------------------------------
// Speaking
// ------------------------------------------------------------------

const isLive = token => session !== null && token === speechToken;

/** Stops speech; events from the speech it cancels are ignored. */
function silence() {
  speechToken += 1;
  if (session) {
    session.utterances = [];
    session.playlist = [];
    session.current = null;
    session.waiting = false;
  }
  if (hasSystemSpeech()) synth.cancel();
  if (audio?.getAttribute('src')) {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
  }
  cancelSentences();
}

function speakFrom(index) {
  silence();
  session.index = index;
  session.queued = index - 1;
  if (!session.voice) {
    askForVoice();
    return;
  }
  session.playing = true;
  session.awaitingVoice = false;
  updatePlayer();
  renderStatus();
  if (index >= session.sentences.length) {
    nextPage();
    return;
  }
  showSentence(index);
  if (session.voice.natural) prepareNaturalVoice();
  fillQueue();
}

function fillQueue() {
  const last = Math.min(session.sentences.length - 1, session.index + LOOKAHEAD);
  while (session.queued < last) {
    session.queued += 1;
    if (session.voice.natural) enqueueNatural(session.queued);
    else enqueueSystem(session.queued);
  }
  if (session.voice.natural && last === session.sentences.length - 1) prepareNextPage();
}

/**
 * With a natural voice, makes the next page's first sentences while this
 * page's last ones are read, so turning the page does not wait for them.
 * PDF pages are drawn when shown, so theirs are made then.
 */
function prepareNextPage() {
  const { book, page } = session;
  if (session.preparedNext || state.pdf || book !== state.book || page >= book.total || !state.pages?.[page]) return;
  session.preparedNext = true;
  const next = new DOMParser().parseFromString(state.pages[page], 'text/html').body;
  for (const { text } of readableSentences(next, session.lang).slice(0, LOOKAHEAD)) {
    sentenceAudio(session.voice.natural, text, session.lang, chosenRate());
  }
}

/** A sentence started: highlight it and queue the ones after it. */
function reached(index) {
  if (session.index > index) return;
  session.index = index;
  showSentence(index);
  fillQueue();
}

/** A sentence ended: go on to the next one, or to the next page after the last. */
function finished(index) {
  if (index === session.sentences.length - 1) nextPage();
  // Some engines skip start events: move on when a sentence ends.
  else if (session.index === index) {
    session.index = index + 1;
    showSentence(index + 1);
    fillQueue();
  }
}

function enqueueSystem(index) {
  const token = speechToken;
  const utterance = new SpeechSynthesisUtterance(session.sentences[index].text);
  utterance.lang = session.lang;
  utterance.rate = chosenRate();
  if (session.voice.system) utterance.voice = session.voice.system;
  utterance.onstart = () => isLive(token) && reached(index);
  utterance.onend = () => isLive(token) && finished(index);
  utterance.onerror = event => {
    if (!isLive(token) || ['interrupted', 'canceled'].includes(event.error)) return;
    console.error('Read aloud failed:', event.error);
    if (naturalVoicesOffered(session.lang).length) {
      pause();
      toast("This browser's voice did not work. Choose a natural voice in the player.");
    } else {
      stopReading();
      toast('Reading aloud stopped. This browser has no voice for this text.');
    }
  };
  // Keep a reference: Chrome can drop events of utterances it no longer holds.
  session.utterances.push(utterance);
  synth.speak(utterance);
}

function enqueueNatural(index) {
  const request = sentenceAudio(session.voice.natural, session.sentences[index].text, session.lang, chosenRate());
  session.playlist.push({ index, request });
  playNext(speechToken);
}

/** Plays the next natural sentence once its audio is made. */
async function playNext(token) {
  if (!isLive(token) || session.current || !session.playlist.length) return;
  const item = session.playlist.shift();
  session.current = item;
  const slow = setTimeout(() => {
    if (!isLive(token)) return;
    session.waiting = true;
    renderStatus();
  }, SLOW_MS);
  let url;
  try {
    url = await item.request;
  } catch (error) {
    if (isLive(token)) naturalVoiceFailed(error);
    return;
  } finally {
    clearTimeout(slow);
  }
  if (!isLive(token)) return;

  const player = audioElement();
  let failed = false;
  const playbackFailed = error => {
    // Interrupted by a pause or the next sentence: nothing failed.
    if (failed || !isLive(token) || error?.name === 'AbortError') return;
    failed = true;
    session.playFailures = (session.playFailures ?? 0) + 1;
    if (session.playFailures > 1) {
      naturalVoiceFailed(error);
      return;
    }
    // A sentence that will not play is skipped, so reading goes on.
    console.error('A sentence could not be played:', error);
    session.current = null;
    finished(item.index);
    playNext(token);
  };
  player.onplaying = () => {
    if (!isLive(token)) return;
    session.waiting = false;
    session.playFailures = 0;
    renderStatus();
    reached(item.index);
  };
  player.onerror = () => playbackFailed(player.error);
  player.onended = () => {
    if (!isLive(token)) return;
    session.current = null;
    finished(item.index);
    playNext(token);
  };
  player.onpause = () => {
    // Paused by the system (headphones unplugged, a call): pause reading too.
    if (isLive(token) && session.playing && !player.ended) pause();
  };
  player.src = url;
  player.play().catch(error => {
    if (!isLive(token)) return;
    if (error.name === 'NotAllowedError') {
      pause();
      toast('Press play to start listening.');
    } else {
      playbackFailed(error);
    }
  });
}

function naturalVoiceFailed(error) {
  console.error('The natural voice failed:', error);
  stopReading();
  toast('Reading aloud stopped: the natural voice did not work in this browser.');
}

/** Loads the session's natural voice, downloading it the first time, and shows how far it is. */
function prepareNaturalVoice() {
  const voice = session.voice.natural;
  if (isVoiceReady(voice) || session.load?.voice === voice) return;
  const current = session;
  const stillWanted = () => session === current && session.voice?.natural === voice;
  const done = () => {
    if (session === current && session.load?.voice === voice) session.load = null;
  };
  session.load = { voice, percent: downloaded.has(voice.id) ? null : 0 };
  renderStatus();
  loadVoice(voice, (loaded, total) => {
    if (!stillWanted()) return;
    session.load.percent = Math.min(99, Math.floor((100 * loaded) / (total || voice.size)));
    renderStatus();
  }).then(
    () => {
      done();
      if (!session) return;
      renderStatus();
      // The size leaves the voice's name in the menu.
      fillVoices();
    },
    error => {
      done();
      if (!stillWanted()) return;
      console.error('The natural voice could not be loaded:', error);
      pause();
      renderStatus();
      toast(`${voice.name} could not be downloaded. Check your connection and try again.`);
    },
  );
}

/** No voice reads the book's language yet: the player waits for the reader to choose a natural one. */
function askForVoice() {
  session.playing = false;
  session.awaitingVoice = true;
  updatePlayer();
  renderStatus();
}

/** Lets phones play the natural voices' audio later, when it is ready: call it on the reader's tap. */
function primeAudio() {
  if (!session?.voice?.natural) return;
  const player = audioElement();
  if (player.getAttribute('src')) return;
  player.src = SILENCE;
  player.play().catch(() => {});
}

function nextPage() {
  const book = session.book;
  if (book.page >= book.total) {
    stopReading();
    toast('You reached the end of the book.');
    return;
  }
  silence();
  // The page render calls pageRendered, which starts reading the new page.
  goToPage(book.page + 1);
}

/**
 * Highlights a sentence and scrolls it into view if it is not, unless the
 * reader is selecting or translating: the page then stays under their finger.
 */
function showSentence(index, { scroll = true } = {}) {
  const sentence = session.sentences[index];
  if (!CSS.highlights) return;
  if (!sentence) {
    CSS.highlights.delete(HIGHLIGHT_NAME);
    return;
  }
  CSS.highlights.set(HIGHLIGHT_NAME, new Highlight(sentence.range));
  if (!scroll || isSelectionActive()) return;
  const scroller = $('scroller');
  const view = scroller.getBoundingClientRect();
  const box = sentence.range.getBoundingClientRect();
  // Leave room for the player along the bottom.
  if (box.top < view.top + 40 || box.bottom > view.bottom - 90) {
    scroller.scrollTop += box.top - view.top - view.height / 4;
  }
}

/** Keeps reading across page changes, and stops when another book opens. */
function pageRendered() {
  if (!session) return;
  if (state.book !== session.book) {
    stopReading();
    return;
  }
  const turned = state.book.page !== session.page;
  session.page = state.book.page;
  if (turned) session.preparedNext = false;
  session.sentences = readableSentences(textRoot(), session.lang);
  if (turned) {
    // A turned page, by the reader or at the end of the last one, is read from the top.
    if (session.playing) speakFrom(0);
    else session.index = 0;
  } else {
    // The same page drawn again (a new text size): only the highlight needs redrawing.
    showSentence(session.index, { scroll: false });
  }
}

/** The first sentence to read: the selected one, or else the first one in view. */
function startIndex() {
  const { sentences } = session;
  const selection = state.selection;
  if (selection?.bookId === state.book.id && selection.page === state.book.page) {
    const selected = sentences.findIndex(sentence => sentence.end > selection.start);
    if (selected >= 0) return selected;
  }
  const top = $('scroller').getBoundingClientRect().top;
  return Math.max(0, sentences.findIndex(sentence => sentence.range.getBoundingClientRect().bottom > top + 8));
}

/** Starts reading the open page, from the selection or the top of the view. */
export function startReading() {
  if (!state.book) return;
  if (!canReadAloud()) {
    toast('This browser cannot read aloud.');
    return;
  }
  silence();
  const lang = bookLanguage();
  const voice = pickVoice(lang);
  if (!voice && !naturalVoicesOffered(lang).length) {
    toast('This browser has no voice for this text.');
    return;
  }
  session = {
    book: state.book,
    page: state.book.page,
    lang,
    sentences: readableSentences(textRoot(), lang),
    index: 0,
    playing: false,
    queued: -1,
    voice,
    utterances: [],
    playlist: [],
    current: null,
    load: null,
    waiting: false,
    awaitingVoice: false,
  };
  clearTimeout(releaseTimer);
  const index = startIndex();
  closeSelection();
  openPlayer();
  speakFrom(index);
  primeAudio();
}

export function stopReading() {
  if (!session) return;
  silence();
  session = null;
  CSS.highlights?.delete(HIGHLIGHT_NAME);
  $('player').hidden = true;
  document.body.classList.remove('listening');
  $('listen').setAttribute('aria-pressed', 'false');
  renderStatus();
  updateMediaSession();
  keepScreenOn(false);
  releaseEngineLater();
}

/** Lets the natural voices' engine go a while after reading stops; a download under way finishes first. */
function releaseEngineLater() {
  clearTimeout(releaseTimer);
  releaseTimer = setTimeout(() => releaseVoices() || releaseEngineLater(), RELEASE_MS);
}

function pause() {
  silence();
  session.playing = false;
  updatePlayer();
  renderStatus();
}

/** Pauses reading aloud, if it is playing: dictation starts, and the microphone would hear it. */
export function pauseReading() {
  if (session?.playing) pause();
}

/** Starts reading, or pauses and resumes it (the L key and the player's button). */
export function toggleReading() {
  if (!session) startReading();
  else if (session.playing) pause();
  else if (!session.voice) $('playerVoice').focus();
  else {
    speakFrom(session.index);
    primeAudio();
  }
}

function skip(step) {
  if (!session) return;
  const index = Math.max(0, session.index + step);
  if (session.playing) {
    speakFrom(index);
    primeAudio();
  } else {
    session.index = Math.min(index, session.sentences.length - 1);
    showSentence(session.index);
  }
}

/** Applies a new voice or speed to the sentence being read. */
function restartSentence() {
  if (!session?.playing) return;
  speakFrom(session.index);
  primeAudio();
}

// ------------------------------------------------------------------
// The player
// ------------------------------------------------------------------

function openPlayer() {
  fillVoices();
  $('player').hidden = false;
  document.body.classList.add('listening');
  $('listen').setAttribute('aria-pressed', 'true');
}

function updatePlayer() {
  const button = $('playerToggle');
  const playing = session?.playing;
  button.innerHTML = playing ? PAUSE_ICON : PLAY_ICON;
  button.setAttribute('aria-label', playing ? 'Pause' : 'Resume');
  button.title = playing ? 'Pause (L)' : 'Resume (L)';
  updateMediaSession();
  keepScreenOn(Boolean(playing));
}

/**
 * Keeps a phone's screen on while reading aloud: once it locks, the page is
 * suspended and reading stops after the sentence being spoken.
 */
function keepScreenOn(on) {
  if (!on) {
    const held = wakeLock;
    wakeLock = null;
    held?.then(sentinel => sentinel?.release()).catch(() => {});
    return;
  }
  if (wakeLock || !navigator.wakeLock || document.visibilityState !== 'visible') return;
  const request = navigator.wakeLock.request('screen').then(
    sentinel => {
      // Released by the browser when the page is hidden; asked for again when it is shown.
      sentinel.addEventListener('release', () => wakeLock === request && (wakeLock = null));
      return sentinel;
    },
    // Refused, in battery saver for example: the screen locks as usual.
    () => {
      if (wakeLock === request) wakeLock = null;
      return null;
    },
  );
  wakeLock = request;
}

/** The line above the player: a voice downloading or loading, a sentence being prepared, or a voice to choose. */
function renderStatus() {
  let text = '';
  if (session?.load) {
    const { voice, percent } = session.load;
    text = percent === null ? `Loading ${voice.name}…` : `Downloading ${voice.name} · ${percent}%`;
  } else if (session && !session.voice) {
    text = 'Choose a voice for this book. Natural voices download once.';
  } else if (session?.waiting && session.playing) {
    text = 'Preparing…';
  }
  const status = $('playerStatus');
  status.textContent = text;
  status.hidden = !text;
  document.body.classList.toggle('voice-status', Boolean(text));
}

const naturalLabel = voice =>
  [voice.name, voice.accent].filter(Boolean).join(' · ') + (downloaded.has(voice.id) ? '' : ` (${formatSize(voice.size)})`);

/** "Microsoft Aria Online (Natural) - English (United States)" → "Aria Online (Natural)". */
const shortName = voice => voice.name.replace(/^(Microsoft|Google)\s+/, '').replace(/\s+-\s+[^-]+$/, '');

/**
 * Lists the device's voices for the book's language, most natural first
 * (all its voices if none speaks the language and no natural voice does),
 * and the natural voices for the language, each with its size until it is
 * downloaded.
 */
function fillVoices() {
  const select = $('playerVoice');
  const lang = session?.lang ?? 'en';
  const all = allSystemVoices();
  const system = voicesFor(lang, all);
  const naturals = naturalVoicesOffered(lang);
  const listed = system.length || naturals.length ? system : [...all].sort((a, b) => a.name.localeCompare(b.name));
  const saved = savedVoice(lang) ?? '';
  const savedSystem = all.find(voice => voice.voiceURI === saved);
  if (savedSystem && !listed.includes(savedSystem)) listed.unshift(savedSystem);

  const auto = chooseVoice({ lang, saved: '', systemVoices: system, downloaded, soundsNatural });
  const autoLabel = auto?.natural ? auto.natural.name : auto?.system ? shortName(auto.system) : null;
  let first = 'Default voice';
  // The name first: a narrow player cuts the end off.
  if (autoLabel) first = `${autoLabel} · auto`;
  else if (naturals.length) first = 'Choose a voice';
  select.replaceChildren(new Option(first, ''));
  for (const voice of listed) select.add(new Option(`${shortName(voice)} · ${voice.lang}`, voice.voiceURI));
  if (naturals.length) {
    const group = document.createElement('optgroup');
    group.label = 'Natural voices · download once';
    for (const voice of naturals) group.append(new Option(naturalLabel(voice), NATURAL_PREFIX + voice.id));
    select.append(group);
  }
  select.value = [...select.options].some(option => option.value === saved) ? saved : '';
  select.disabled = select.options.length === 1;
}

/** Shows the book and the play state on the lock screen and headphone controls, while a natural voice plays. */
function updateMediaSession() {
  const media = navigator.mediaSession;
  if (!media) return;
  if (!session) {
    media.playbackState = 'none';
    return;
  }
  if (globalThis.MediaMetadata && media.metadata?.title !== session.book.title) {
    media.metadata = new MediaMetadata({ title: session.book.title, artist: session.book.author ?? '', album: 'Margin' });
  }
  media.playbackState = session.playing ? 'playing' : 'paused';
}

function chooseFromMenu(value) {
  preferences.set(voiceKey(session.lang), value);
  session.voice = pickVoice(session.lang);
  // Choosing a natural voice is the go-ahead to download it: start now.
  if (session.voice?.natural) prepareNaturalVoice();
  if (session.playing || session.awaitingVoice) {
    speakFrom(session.index);
    primeAudio();
  } else {
    renderStatus();
  }
}

/** Voices load after the page in some browsers; a session waiting for one starts when it comes. */
function voicesChanged() {
  if (!session) return;
  fillVoices();
  if (session.voice) return;
  session.voice = pickVoice(session.lang);
  if (session.voice && session.awaitingVoice) speakFrom(session.index);
  else renderStatus();
}

export function initReadAloud() {
  if (!canReadAloud()) {
    $('listen').hidden = true;
    $('listenSelection').hidden = true;
    return;
  }
  const rates = $('playerRate');
  for (const rate of RATES) rates.add(new Option(`${rate}×`, rate));
  rates.value = chosenRate();

  $('listen').onclick = () => (session ? stopReading() : startReading());
  $('listenSelection').onclick = startReading;
  $('playerToggle').onclick = toggleReading;
  $('playerBack').onclick = () => skip(-1);
  $('playerForward').onclick = () => skip(1);
  $('playerClose').onclick = stopReading;
  rates.onchange = () => {
    preferences.set('rate', rates.value);
    restartSentence();
  };
  $('playerVoice').onchange = event => session && chooseFromMenu(event.target.value);
  if (hasSystemSpeech()) synth.addEventListener?.('voiceschanged', voicesChanged);

  const actions = {
    play: () => session && !session.playing && toggleReading(),
    pause: () => session?.playing && toggleReading(),
    previoustrack: () => skip(-1),
    nexttrack: () => skip(1),
    stop: stopReading,
  };
  for (const [action, handler] of Object.entries(actions)) {
    try {
      navigator.mediaSession?.setActionHandler(action, handler);
    } catch {
      // Not every browser knows every action.
    }
  }

  findDownloadedVoices().then(() => session && fillVoices());
  onPageRendered(pageRendered);
  document.addEventListener('visibilitychange', () => keepScreenOn(Boolean(session?.playing)));
}
