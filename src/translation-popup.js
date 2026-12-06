/**
 * The translation popup: shows the meaning of the selected text next to it,
 * offers to save it as a vocabulary word, and holds the language settings.
 */

import { $ } from './dom.js';
import { notifyAnnotationsChanged, persist, state } from './state.js';
import { preferences } from './storage.js';
import { exceedsLengthLimit, isRightToLeft, translateText } from './translator.js';

/** Changes whenever a lookup starts or the popup closes, so late answers are dropped. */
let lookupId = 0;
/** The selection whose translation is shown. */
let shown = null;

const MARGIN = 12;

export const isTranslationOpen = () => !$('translation').hidden;

export function closeTranslation() {
  lookupId++;
  shown = null;
  $('translation').hidden = true;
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

/** Opens the popup for `selection` and looks up its translation. */
export async function showTranslation(selection) {
  const id = ++lookupId;
  const source = $('source').value;
  const target = $('target').value;
  shown = selection;
  $('lookupWord').textContent = selection.text;
  $('translation').hidden = false;
  $('saveWord').hidden = true;

  if (exceedsLengthLimit(selection.text)) {
    showMessage('Select a shorter phrase to translate. You can still highlight this passage.');
    return;
  }
  if (source === target) {
    showMessage('Choose different languages below. You can still highlight this passage.');
    return;
  }

  showMessage('Translating…');
  let meaning;
  try {
    meaning = await translateText(selection.text, source, target);
  } catch {
    if (id === lookupId) showMessage('Translation unavailable. Try again later. Highlighting still works.');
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

function showMessage(message) {
  const element = document.createElement('div');
  element.className = 'message';
  element.textContent = message;
  $('translationResult').replaceChildren(element);
  positionTranslation();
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
    };
  }
}
