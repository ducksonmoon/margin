/**
 * Selecting text on the page: the floating Highlight / Translate toolbar,
 * and keeping or removing highlights.
 *
 * The selection is captured once, so Highlight and Translate can both act on
 * it in either order: highlighting keeps the translation open, and works
 * while a translation is loading or unavailable.
 */

import { $ } from './dom.js';
import { findHighlight, selectionKey, textOffsets, textRoot } from './highlights.js';
import { notifyAnnotationsChanged, persist, state } from './state.js';
import { closeTranslation, isTranslationOpen, positionTranslation, showTranslation } from './translation-popup.js';

/** Keys of highlights being saved or removed; their buttons wait meanwhile. */
const pendingHighlights = new Set();

const TOOLBAR_MARGIN = 8;
const SELECTION_KEYS = ['Shift', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'];

/** True while the toolbar or the translation popup is showing. */
export const isSelectionActive = () => !$('selectionbar').hidden || isTranslationOpen();

export function closeSelection() {
  state.selection = null;
  $('selectionbar').hidden = true;
  closeTranslation();
}

/** Syncs both Highlight buttons (toolbar and popup) with the selection. */
export function refreshHighlightButtons() {
  const kept = Boolean(findHighlight(state.selection));
  const pending = pendingHighlights.has(selectionKey(state.selection));
  for (const id of ['highlight', 'popupHighlight']) {
    const button = $(id);
    button.textContent = kept ? '✓ Highlighted' : '● Highlight';
    button.setAttribute('aria-pressed', String(kept));
    button.title = kept ? 'Remove this highlight' : 'Keep this passage';
    button.disabled = !state.selection || pending;
  }
}

/**
 * Records the browser's current selection on the page and shows the toolbar
 * above it. Returns whether there was a usable selection.
 */
function captureSelection() {
  const selection = getSelection();
  if (!selection.rangeCount || selection.isCollapsed) {
    closeSelection();
    return false;
  }

  const range = selection.getRangeAt(0);
  const root = textRoot();
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return false;

  const text = range.toString();
  if (!text.trim()) {
    closeSelection();
    return false;
  }

  const box = range.getBoundingClientRect();
  const start = range.startContainer;
  const { direction } = getComputedStyle(start.nodeType === Node.ELEMENT_NODE ? start : start.parentElement);
  state.selection = {
    bookId: state.book.id,
    page: state.book.page,
    ...textOffsets(range, root),
    text: text.trim(),
    rect: { left: box.left, right: box.right, top: box.top, bottom: box.bottom, direction },
  };
  refreshHighlightButtons();
  showToolbar(state.selection.rect);
  return true;
}

/** Shows the toolbar above the selection, lined up with where it starts: its left edge, or its right one in right-to-left text. */
function showToolbar(rect) {
  const bar = $('selectionbar');
  bar.hidden = false;
  const start = rect.direction === 'rtl' ? rect.right - bar.offsetWidth : rect.left;
  const left = Math.min(innerWidth - bar.offsetWidth - TOOLBAR_MARGIN, start);
  const top = Math.min(innerHeight - bar.offsetHeight - TOOLBAR_MARGIN, rect.top - bar.offsetHeight - TOOLBAR_MARGIN);
  bar.style.left = `${Math.max(TOOLBAR_MARGIN, left)}px`;
  bar.style.top = `${Math.max(TOOLBAR_MARGIN, top)}px`;
}

/** Keeps the selected passage, or removes it if it is already highlighted. */
async function toggleHighlight() {
  const selection = state.selection;
  if (!selection || selection.bookId !== state.book.id || selection.page !== state.book.page) return;
  const key = selectionKey(selection);
  if (pendingHighlights.has(key)) return;

  const owner = state.book;
  const existing = findHighlight(selection);
  const { bookId, page, start, end, text } = selection;
  const note = existing ?? { id: crypto.randomUUID(), bookId, page, start, end, text, note: '' };

  pendingHighlights.add(key);
  if (existing) owner.notes = owner.notes.filter(item => item.id !== existing.id);
  else owner.notes.push(note);
  refreshHighlightButtons();

  if (await persist(owner)) {
    notifyAnnotationsChanged(owner);
    // The highlight now shows the passage; clear the browser's selection
    // color unless the reader has already selected something else.
    if (selectionKey(state.selection) === key) getSelection().removeAllRanges();
  } else if (existing) {
    owner.notes.push(existing);
  } else {
    owner.notes = owner.notes.filter(item => item.id !== note.id);
  }

  pendingHighlights.delete(key);
  refreshHighlightButtons();
  if (isTranslationOpen()) positionTranslation();
}

function translateSelection() {
  if (!state.selection) return;
  $('selectionbar').hidden = true;
  refreshHighlightButtons();
  showTranslation(state.selection);
}

export function initSelection() {
  const paper = $('paper');
  // Wait for the browser to finish updating the selection.
  paper.addEventListener('mouseup', () => setTimeout(captureSelection, 0));
  paper.addEventListener('keyup', event => {
    if (SELECTION_KEYS.includes(event.key)) captureSelection();
  });
  paper.addEventListener('dblclick', () => setTimeout(() => {
    if (captureSelection()) translateSelection();
  }, 0));

  // Clicking the toolbar must not clear the selection it acts on.
  $('selectionbar').addEventListener('mousedown', event => event.preventDefault());
  document.addEventListener('pointerdown', event => {
    if (!event.target.closest('#translation, #selectionbar')) closeSelection();
  });

  $('highlight').onclick = toggleHighlight;
  $('popupHighlight').onclick = toggleHighlight;
  $('translate').onclick = translateSelection;
}
