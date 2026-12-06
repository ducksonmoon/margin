/**
 * The translation popup: shows the meaning of the selected text next to it,
 * offers to save it as a vocabulary word, and holds the language and service
 * settings.
 *
 * Text is translated on the reader's device (private-translator.js) or by
 * MyMemory online (translator.js). The first time a pair could be
 * translated on the device, the popup offers its model; the reader's answer
 * is kept as the service. Until then, pairs with no model on the device are
 * translated online, as they always were.
 */

import { $ } from './dom.js';
import { clearLookup } from './highlights.js';
import { notifyAnnotationsChanged, persist, state } from './state.js';
import { preferences } from './storage.js';
import { exceedsLengthLimit, isRightToLeft, translateText } from './translator.js';
import {
  ModelMissing, canTranslatePrivately, downloadModel, downloaded, findDownloadedModels, isDownloading, translatePrivately,
} from './private-translator.js';
import { deviceModel, downloadSize, languageName } from './translation-models.js';

/** Changes whenever a lookup starts or the popup closes, so late answers are dropped. */
let lookupId = 0;
/** The selection whose translation is shown. */
let shown = null;
/** Settles once the models kept from earlier visits are known. */
let modelsFound = Promise.resolve();

const MARGIN = 12;
/** The preference that keeps the reader's choice of service. */
const SERVICE = 'translation-service';
/** The device translates passages too, but a long one keeps the reader waiting. */
const MAX_DEVICE_CHARACTERS = 2000;

export const isTranslationOpen = () => !$('translation').hidden;

export function closeTranslation() {
  lookupId++;
  shown = null;
  $('translation').hidden = true;
  clearLookup();
}

/**
 * Places the popup below the selection, or above it when there is no room,
 * lined up with where the selection starts: its left edge, or its right one
 * in right-to-left text.
 */
export function positionTranslation() {
  const popup = $('translation');
  const rect = shown?.rect ?? { left: innerWidth / 2, top: 100, bottom: 120 };
  const height = popup.getBoundingClientRect().height;
  const below = rect.bottom + MARGIN;
  const top = below + height < innerHeight - MARGIN ? below : rect.top - height - MARGIN;
  const start = rect.direction === 'rtl' ? rect.right - popup.offsetWidth : rect.left;
  popup.style.left = `${clamp(start, MARGIN, innerWidth - popup.offsetWidth - MARGIN)}px`;
  popup.style.top = `${clamp(top, MARGIN, innerHeight - height - MARGIN)}px`;
}

/** 'device' or 'online' once the reader has chosen; null before. */
const chosenService = () => {
  const saved = preferences.get(SERVICE);
  return saved === 'device' || saved === 'online' ? saved : null;
};

/** The model that translates the pair on this device, or null when the device cannot. */
const usableModel = (source, target) => (canTranslatePrivately() ? deviceModel(source, target) : null);

const pairName = (source, target) => `${languageName(source)} → ${languageName(target)}`;

/** "15 MB" */
const formatSize = bytes => `${Math.max(1, Math.round(bytes / 1e6))} MB`;

/** Opens the popup for `selection` and looks up its translation. */
export async function showTranslation(selection) {
  const id = ++lookupId;
  const source = $('source').value;
  const target = $('target').value;
  shown = selection;
  $('lookupWord').textContent = selection.text;
  $('translationResult').replaceChildren();
  $('translation').hidden = false;
  $('saveWord').hidden = true;
  updateService();
  await modelsFound;
  if (id !== lookupId) return;

  if (source === target) {
    showMessage('Choose different languages below. You can still highlight this passage.');
    return;
  }
  const service = chosenService();
  const model = usableModel(source, target);
  if (service === 'online' || (!model && service === null)) {
    lookUp(selection, source, target, 'online', id);
  } else if (!model) {
    const reason = canTranslatePrivately()
      ? `${pairName(source, target)} can’t be translated on this device yet.`
      : 'This browser can’t translate on the device.';
    showOffer(reason, [{ label: 'Translate online this time', run: () => lookUp(selection, source, target, 'online', id) }]);
  } else if (!downloaded.has(model) && !isDownloading(model)) {
    offerDownload(selection, source, target, service === null, id);
  } else {
    lookUp(selection, source, target, 'device', id);
  }
}

/** Offers the pair's model, or MyMemory instead. */
function offerDownload(selection, source, target, firstTime, id) {
  const size = formatSize(downloadSize(deviceModel(source, target)));
  const text = firstTime
    ? `Translate on this device? After one ${size} download, the text you select never leaves your device, and translation works offline.`
    : `${pairName(source, target)} needs a ${size} download to translate on this device.`;
  showOffer(text, [
    {
      label: `Download · ${size}`,
      primary: true,
      run: () => {
        setService('device');
        lookUp(selection, source, target, 'device', id);
      },
    },
    firstTime
      ? { label: 'Use MyMemory online', run: () => { setService('online'); lookUp(selection, source, target, 'online', id); } }
      : { label: 'Translate online this time', run: () => lookUp(selection, source, target, 'online', id) },
  ]);
}

/** Translates the selection with one service, downloading the device's models first if they are missing. */
async function lookUp(selection, source, target, how, id) {
  const text = selection.text;
  if (how === 'online' && exceedsLengthLimit(text)) {
    showMessage('Select a shorter phrase to translate. You can still highlight this passage.');
    return;
  }
  if (how === 'device' && text.length > MAX_DEVICE_CHARACTERS) {
    showMessage('Select a shorter passage to translate. You can still highlight this passage.');
    return;
  }

  let meaning;
  try {
    if (how === 'device') {
      const model = deviceModel(source, target);
      if (!downloaded.has(model)) {
        showMessage(`Downloading ${pairName(source, target)}…`);
        await downloadModel(model, (loaded, total) => {
          if (id === lookupId) showMessage(`Downloading ${pairName(source, target)} · ${Math.floor((loaded / total) * 100)}%`);
        });
        if (id !== lookupId) return;
      }
      showMessage('Translating…');
      meaning = await translatePrivately(text, source, target);
    } else {
      showMessage('Translating…');
      meaning = await translateText(text, source, target);
    }
  } catch (error) {
    if (id === lookupId) showFailure(error, selection, source, target, how, id);
    return;
  }
  if (id !== lookupId) return;

  const result = document.createElement('div');
  result.dir = isRightToLeft(target) ? 'rtl' : 'ltr';
  result.lang = target;
  result.textContent = meaning;
  $('translationResult').replaceChildren(result);
  offerToSaveWord(selection, meaning, target, id);
  positionTranslation();
}

function showFailure(error, selection, source, target, how, id) {
  const retry = { label: 'Try again', run: () => showTranslation(selection) };
  if (how === 'online') {
    const model = usableModel(source, target);
    if (!navigator.onLine && model && downloaded.has(model)) {
      showOffer('You’re offline, and MyMemory needs a connection. This device can translate it instead.', [{
        label: 'Translate on this device',
        primary: true,
        run: () => {
          setService('device');
          lookUp(selection, source, target, 'device', id);
        },
      }]);
    } else if (!navigator.onLine) {
      showOffer('You’re offline, and MyMemory needs a connection.', [retry]);
    } else {
      showMessage('Translation unavailable. Try again later. Highlighting still works.');
    }
  } else if (error instanceof ModelMissing) {
    showTranslation(selection);
  } else if (!downloaded.has(deviceModel(source, target))) {
    showOffer('The translation model could not be downloaded. Check your connection and try again.', [retry]);
  } else {
    console.error('Translation on this device failed:', error);
    showOffer('Translation on this device failed.', [
      { label: 'Translate online this time', run: () => lookUp(selection, source, target, 'online', id) },
    ]);
  }
}

function showMessage(message) {
  const element = document.createElement('div');
  element.className = 'message';
  element.textContent = message;
  $('translationResult').replaceChildren(element);
  positionTranslation();
}

/** A message with buttons: `[{ label, primary, run }]`. */
function showOffer(message, actions) {
  const offer = document.createElement('div');
  offer.className = 'offer';
  const text = document.createElement('p');
  text.className = 'message';
  text.textContent = message;
  const buttons = document.createElement('div');
  buttons.className = 'offer-actions';
  for (const action of actions) {
    const button = document.createElement('button');
    button.textContent = action.label;
    if (action.primary) button.className = 'primary';
    button.onclick = action.run;
    buttons.append(button);
  }
  offer.append(text, buttons);
  $('translationResult').replaceChildren(offer);
  positionTranslation();
}

function setService(service) {
  preferences.set(SERVICE, service);
  updateService();
}

/** Shows the service that translates the chosen pair, and what it means for the text. */
function updateService() {
  const select = $('service');
  const model = usableModel($('source').value, $('target').value);
  const service = chosenService() ?? (model ? 'device' : 'online');
  select.querySelector('option[value="device"]').disabled = !canTranslatePrivately();
  select.value = service;
  let note;
  if (service === 'online') note = 'Selected text is sent to MyMemory. Online translation; daily limits apply.';
  else if (model) note = 'Translated in your browser with Mozilla’s Firefox Translations models. Selected text stays on this device, even offline.';
  else note = `${pairName($('source').value, $('target').value)} can’t be translated on this device yet; Margin asks before sending text to MyMemory.`;
  $('serviceNote').textContent = note;
}

function offerToSaveWord(selection, meaning, target, id) {
  const owner = state.books.find(book => book.id === selection.bookId);
  const button = $('saveWord');
  if (!owner) return;

  const alreadySaved = owner.words.some(word => word.text === selection.text && word.target === target);
  button.hidden = false;
  button.textContent = alreadySaved ? '✓ Word saved' : '＋ Save word';
  button.disabled = alreadySaved;
  button.onclick = async () => {
    const word = { id: crypto.randomUUID(), text: selection.text, meaning, target, page: selection.page };
    button.disabled = true;
    owner.words.push(word);
    if (await persist(owner)) {
      notifyAnnotationsChanged(owner);
      if (id === lookupId) button.textContent = '✓ Word saved';
    } else {
      owner.words = owner.words.filter(item => item.id !== word.id);
      if (id === lookupId) button.disabled = false;
    }
  };
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export function initTranslationPopup() {
  $('closeTranslation').onclick = closeTranslation;
  $('translation').querySelector('details').ontoggle = positionTranslation;

  for (const id of ['source', 'target']) {
    const select = $(id);
    const saved = preferences.get(id);
    if (saved && [...select.options].some(option => option.value === saved)) select.value = saved;
    select.onchange = () => {
      preferences.set(id, select.value);
      if (shown) showTranslation(shown);
      else updateService();
    };
  }
  $('service').onchange = () => {
    setService($('service').value);
    if (shown) showTranslation(shown);
  };
  modelsFound = findDownloadedModels().then(updateService);
  updateService();
}
