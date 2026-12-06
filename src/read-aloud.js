/**
 * Read aloud: the browser's speech synthesis reads the open book sentence by
 * sentence. The sentence being spoken is highlighted and kept in view, and
 * pages turn on their own at the end of each page.
 *
 * It picks the most natural voice the device offers for the book's language:
 * neural "Natural" voices in Edge, Google voices in Chrome, Siri, Premium and
 * Enhanced voices on Apple devices. The reader can choose another voice and
 * the speed; both are remembered. Speech never leaves the browser's own
 * engine, so there is nothing to sign up for or pay.
 */

import { $, toast } from './dom.js';
import { textRoot } from './highlights.js';
import { goToPage, onPageRendered } from './reader.js';
import { readableSentences, voicesFor } from './read-aloud-text.js';
import { closeSelection } from './selection.js';
import { state } from './state.js';
import { preferences } from './storage.js';

const HIGHLIGHT_NAME = 'reading';
/** Sentences queued behind the one being spoken, so speech flows without waiting on the page. */
const LOOKAHEAD = 2;
const RATES = [0.8, 1, 1.2, 1.4, 1.6, 2];
const PLAY_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.5v11l9-5.5z"/></svg>';
const PAUSE_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.5h3v11H4zM9 2.5h3v11H9z"/></svg>';

const synth = globalThis.speechSynthesis;
export const canReadAloud = () => Boolean(synth && globalThis.SpeechSynthesisUtterance);

/**
 * The open reading session, or null while the player is closed:
 * `{ book, page, lang, sentences, index, playing, queued, utterances }`.
 */
let session = null;
/** Changes whenever speech is cancelled, so late events from cancelled utterances are ignored. */
let speechToken = 0;

// ------------------------------------------------------------------
// Voice, speed and language
// ------------------------------------------------------------------

/** The voice to read with: the reader's choice, or else the most natural one for the language. */
function chosenVoice() {
  const saved = preferences.get('voice');
  const voices = synth.getVoices();
  return voices.find(voice => voice.voiceURI === saved) ?? voicesFor(session.lang, voices)[0];
}

function chosenRate() {
  const rate = Number(preferences.get('rate'));
  return RATES.includes(rate) ? rate : 1;
}

/** The book's language from its metadata, or a guess from the page's script. */
function bookLanguage() {
  if (state.book.language) return state.book.language;
  const text = textRoot().textContent.slice(0, 3000);
  const arabicScript = text.match(/[؀-ۿ]/g)?.length ?? 0;
  const latin = text.match(/[A-Za-z]/g)?.length ?? 0;
  return arabicScript > latin ? 'fa' : document.documentElement.lang || 'en';
}

// ------------------------------------------------------------------
// Speaking
// ------------------------------------------------------------------

const isLive = token => session !== null && token === speechToken;

/** Stops speech; events from the utterances it cancels are ignored. */
function silence() {
  speechToken += 1;
  if (session) session.utterances = [];
  synth?.cancel();
}

function speakFrom(index) {
  silence();
  session.index = index;
  session.queued = index - 1;
  session.playing = true;
  updatePlayer();
  if (index >= session.sentences.length) {
    nextPage();
    return;
  }
  showSentence(index);
  fillQueue();
}

function fillQueue() {
  const last = Math.min(session.sentences.length - 1, session.index + LOOKAHEAD);
  while (session.queued < last) {
    session.queued += 1;
    enqueue(session.queued);
  }
}

function enqueue(index) {
  const token = speechToken;
  const utterance = new SpeechSynthesisUtterance(session.sentences[index].text);
  utterance.lang = session.lang;
  utterance.rate = chosenRate();
  const voice = chosenVoice();
  if (voice) utterance.voice = voice;

  const reach = () => {
    if (!isLive(token) || session.index > index) return;
    session.index = index;
    showSentence(index);
    fillQueue();
  };
  utterance.onstart = reach;
  utterance.onend = () => {
    if (!isLive(token)) return;
    if (index === session.sentences.length - 1) nextPage();
    // Some engines skip start events: move on when a sentence ends.
    else if (session.index === index) {
      session.index = index + 1;
      showSentence(index + 1);
      fillQueue();
    }
  };
  utterance.onerror = event => {
    if (!isLive(token) || ['interrupted', 'canceled'].includes(event.error)) return;
    console.error('Read aloud failed:', event.error);
    stopReading();
    toast('Reading aloud stopped. This browser has no voice for this text.');
  };
  // Keep a reference: Chrome can drop events of utterances it no longer holds.
  session.utterances.push(utterance);
  synth.speak(utterance);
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

/** Highlights a sentence and scrolls it into view if it is not. */
function showSentence(index, { scroll = true } = {}) {
  const sentence = session.sentences[index];
  if (!CSS.highlights) return;
  if (!sentence) {
    CSS.highlights.delete(HIGHLIGHT_NAME);
    return;
  }
  CSS.highlights.set(HIGHLIGHT_NAME, new Highlight(sentence.range));
  if (!scroll) return;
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
  session = {
    book: state.book,
    page: state.book.page,
    lang,
    sentences: readableSentences(textRoot(), lang),
    index: 0,
    playing: false,
    queued: -1,
    utterances: [],
  };
  const index = startIndex();
  closeSelection();
  openPlayer();
  speakFrom(index);
}

export function stopReading() {
  if (!session) return;
  silence();
  session = null;
  CSS.highlights?.delete(HIGHLIGHT_NAME);
  $('player').hidden = true;
  document.body.classList.remove('listening');
  $('listen').setAttribute('aria-pressed', 'false');
}

function pause() {
  silence();
  session.playing = false;
  updatePlayer();
}

/** Starts reading, or pauses and resumes it (the L key and the player's button). */
export function toggleReading() {
  if (!session) startReading();
  else if (session.playing) pause();
  else speakFrom(session.index);
}

function skip(step) {
  if (!session) return;
  const index = Math.max(0, session.index + step);
  if (session.playing) speakFrom(index);
  else {
    session.index = Math.min(index, session.sentences.length - 1);
    showSentence(session.index);
  }
}

/** Applies a new voice or speed to the sentence being read. */
function restartSentence() {
  if (session?.playing) speakFrom(session.index);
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
}

/** Lists the voices for the book's language (all voices if there are none), most natural first. */
function fillVoices() {
  const select = $('playerVoice');
  const all = synth.getVoices();
  const lang = session?.lang ?? 'en';
  const voices = voicesFor(lang, all);
  const listed = voices.length ? voices : [...all].sort((a, b) => a.name.localeCompare(b.name));
  const saved = preferences.get('voice') ?? '';
  const savedVoice = all.find(voice => voice.voiceURI === saved);
  if (savedVoice && !listed.includes(savedVoice)) listed.unshift(savedVoice);

  select.replaceChildren(new Option(voices[0] ? `Best voice (${shortName(voices[0])})` : 'Default voice', ''));
  for (const voice of listed) select.add(new Option(`${shortName(voice)} · ${voice.lang}`, voice.voiceURI));
  select.value = savedVoice ? saved : '';
  select.disabled = all.length === 0;
}

/** "Microsoft Aria Online (Natural) - English (United States)" → "Aria Online (Natural)". */
const shortName = voice => voice.name.replace(/^(Microsoft|Google)\s+/, '').replace(/\s+-\s+[^-]+$/, '');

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
  $('playerVoice').onchange = event => {
    preferences.set('voice', event.target.value);
    restartSentence();
  };
  // Voices load after the page in some browsers.
  synth.addEventListener?.('voiceschanged', () => {
    if (session) fillVoices();
  });
  onPageRendered(pageRendered);
}
