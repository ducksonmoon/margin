/**
 * Selecting text on the page: the floating Highlight / Translate toolbar,
 * and keeping or removing highlights.
 *
 * The selection is captured once, so Highlight and Translate can both act on
 * it in either order: highlighting keeps the translation open, and works
 * while a translation is loading or unavailable.
 */

import { $ } from './dom.js';
import { findHighlight, markLookup, selectionKey, textOffsets, textRoot } from './highlights.js';
import { notifyAnnotationsChanged, persist, state } from './state.js';
import { closeTranslation, isTranslationOpen, positionTranslation, showTranslation } from './translation-popup.js';

/** Keys of highlights being saved or removed; their buttons wait meanwhile. */
const pendingHighlights = new Set();

const TOOLBAR_MARGIN = 8;
const SELECTION_KEYS = ['Shift', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'];
/**
 * Room for what a phone draws beside a selection: its Copy / Look Up menu,
 * above the selection or, near the top of the screen, below it, and the
 * handles under it.
 */
const MENU_ROOM = 64;
/** Space between the docked toolbar and the edge of the page. */
const DOCK_GAP = 12;
/** How long a touch selection must stay still before the toolbar shows. */
const SETTLE_MS = 300;

/**
 * How the reader last pressed: "mouse", "touch" or "pen". A mouse selects by
 * dragging and lets go (mouseup); a finger selects with a long press and
 * then moves the handles, which fires no mouseup, only selectionchange.
 */
let pointerType = globalThis.matchMedia?.('(pointer: coarse)').matches ? 'touch' : 'mouse';
let settleTimer = 0;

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

/**
 * The space between the header and the footer, or the read-aloud player
 * when it shows: `{ ceiling, floor }` in viewport pixels. Focus mode hides
 * the header and footer.
 */
function pageSpace() {
  let floor = innerHeight;
  for (const element of [document.querySelector('footer'), $('player')]) {
    const box = element?.hidden ? null : element?.getBoundingClientRect();
    if (box?.height && box.top > innerHeight / 2) floor = Math.min(floor, box.top);
  }
  const header = document.querySelector('header')?.getBoundingClientRect();
  const ceiling = header?.height && header.bottom < innerHeight / 2 ? Math.max(0, header.bottom) : 0;
  return { ceiling, floor };
}

/**
 * For a mouse, just above the selection, lined up with where it starts: its
 * left edge, or its right one in right-to-left text.
 *
 * For a finger, docked at the bottom of the page. A phone shows its own menu
 * (Copy, Look Up, Share) beside the selection, above it or below it as room
 * allows, and that menu covers anything a page draws. Docked, the toolbar
 * stays out of its way wherever the selection is, and the same buttons are
 * in the same place every time. When the selection reaches down to the
 * dock, the toolbar docks at the top instead, so it does not cover the
 * selection's handles; the phone's menu then sits beside the selection,
 * well below.
 */
function showToolbar(rect) {
  const bar = $('selectionbar');
  bar.hidden = false;
  const height = bar.offsetHeight;
  const width = bar.offsetWidth;
  if (pointerType !== 'mouse') {
    const { ceiling, floor } = pageSpace();
    const bottom = floor - height - DOCK_GAP;
    const top = ceiling + DOCK_GAP;
    const crowdsBottom = rect.bottom + MENU_ROOM > bottom;
    const roomAtTop = rect.top - MENU_ROOM > top + height;
    bar.style.left = `${Math.max(TOOLBAR_MARGIN, (innerWidth - width) / 2)}px`;
    bar.style.top = `${crowdsBottom && roomAtTop ? top : bottom}px`;
    return;
  }
  const start = rect.direction === 'rtl' ? rect.right - width : rect.left;
  const left = Math.min(innerWidth - width - TOOLBAR_MARGIN, start);
  const top = rect.top - height - TOOLBAR_MARGIN;
  bar.style.left = `${Math.max(TOOLBAR_MARGIN, left)}px`;
  bar.style.top = `${Math.max(TOOLBAR_MARGIN, Math.min(innerHeight - height - TOOLBAR_MARGIN, top))}px`;
}

/**
 * A touch selection: shown once the reader stops moving its handles. A
 * selection that goes away is left alone: tapping the toolbar clears it on
 * phones, and the toolbar still acts on what was selected. Tapping the page
 * closes the toolbar (see initSelection).
 */
function selectionChanged() {
  if (pointerType === 'mouse') return;
  clearTimeout(settleTimer);
  settleTimer = setTimeout(() => {
    if (!getSelection().isCollapsed) captureSelection();
  }, SETTLE_MS);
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

/**
 * Opens the translation. On a phone the browser's selection is cleared
 * first, so its menu goes away instead of covering the popup, and the
 * passage stays marked while the popup is open.
 */
function translateSelection() {
  if (!state.selection) return;
  $('selectionbar').hidden = true;
  if (pointerType !== 'mouse') {
    markLookup(state.selection);
    getSelection().removeAllRanges();
  }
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

  document.addEventListener('selectionchange', selectionChanged);

  // Clicking the toolbar must not clear the selection it acts on.
  $('selectionbar').addEventListener('mousedown', event => event.preventDefault());
  document.addEventListener('pointerdown', event => {
    pointerType = event.pointerType || 'mouse';
    if (!event.target.closest('#translation, #selectionbar')) closeSelection();
  });

  $('highlight').onclick = toggleHighlight;
  $('popupHighlight').onclick = toggleHighlight;
  $('translate').onclick = translateSelection;
}
