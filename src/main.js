/**
 * Margin: a quiet book reader with highlights, notes and in-place translation.
 *
 * This entry point loads the library, wires the header controls and keyboard
 * shortcuts, and connects the feature modules:
 *
 *   reader.js             opening books, rendering pages, navigation, zoom
 *   selection.js          the Highlight / Translate toolbar on selected text
 *   translation-popup.js  translations shown beside the selection
 *   library.js            the library drawer: adding and removing books, backups
 *   backup.js             the library backup file: writing, reading, merging
 *   notebook.js           the notebook drawer: highlights, thoughts, words
 *   dictation.js          the dictation drawer: speech to text, on the device
 *   storage.js            IndexedDB and preferences
 *   offline.js            the service worker (sw.js), updates, installing the app
 */

import './styles/reader.css';
import { $, isTypingTarget, toast } from './dom.js';
import { initDictation } from './dictation.js';
import { closeDrawers, initDrawers, isDrawerOpen } from './drawers.js';
import { paintHighlights } from './highlights.js';
import { initLibrary, openLibrary, sortBooks } from './library.js';
import { initNotebook, openNotebook, renderNotebook } from './notebook.js';
import { initOffline } from './offline.js';
import { initReadAloud, toggleReading } from './read-aloud.js';
import { goToPage, initReader, openBook } from './reader.js';
import { createSampleBook, SAMPLE_BOOK_ID } from './sample-book.js';
import { closeSelection, initSelection, isSelectionActive, refreshHighlightButtons } from './selection.js';
import { missingStarterBooks } from './starter-books.js';
import { onAnnotationsChange, state } from './state.js';
import { keepLibrary, loadBooks, openDatabase, preferences, saveBook } from './storage.js';
import { initTranslationPopup } from './translation-popup.js';

const isFocusMode = () => document.body.classList.contains('focus');

/** Focus mode hides the header and footer so the page fills the window. */
function setFocusMode(on) {
  closeSelection();
  closeDrawers();
  document.body.classList.toggle('focus', on);
  $('exitFocus').hidden = !on;
}

function applyTheme(theme) {
  const night = theme === 'night';
  document.body.classList.toggle('night', night);
  $('theme').querySelector('span').textContent = night ? 'Night' : 'Paper';
  // The browser's bar, or the phone's status bar in the installed app, matches the header.
  document.querySelector('meta[name="theme-color"]').content = night ? '#29312b' : '#fffef9';
}

function toggleTheme() {
  const theme = document.body.classList.contains('night') ? 'paper' : 'night';
  applyTheme(theme);
  preferences.set('theme', theme);
}

/**
 * Escape closes the innermost layer: the selection or translation, then a
 * drawer, then focus mode. F toggles focus mode; arrows turn pages.
 */
function handleKeydown(event) {
  if (event.key === 'Escape') {
    if (isSelectionActive()) closeSelection();
    else if (isDrawerOpen()) closeDrawers({ restoreFocus: true });
    else if (isFocusMode()) setFocusMode(false);
    return;
  }

  const modified = event.ctrlKey || event.metaKey || event.altKey;
  // Shift + arrow extends a text selection; leave it to the browser.
  const extendsSelection = event.shiftKey && event.key.startsWith('Arrow');
  if (modified || extendsSelection || isTypingTarget(event.target) || isDrawerOpen() || !state.book) return;

  if (event.key === 'f' || event.key === 'F') setFocusMode(!isFocusMode());
  else if (event.key === 'l' || event.key === 'L') toggleReading();
  else if (event.key === 'ArrowRight') goToPage(state.book.page + 1);
  else if (event.key === 'ArrowLeft') goToPage(state.book.page - 1);
}

function initControls() {
  initDrawers();
  initTranslationPopup();
  initSelection();
  initReader();
  initLibrary();
  initNotebook();
  initReadAloud();
  initDictation();

  $('libraryToggle').onclick = openLibrary;
  $('notesToggle').onclick = openNotebook;
  $('theme').onclick = toggleTheme;
  $('focus').onclick = () => setFocusMode(true);
  $('exitFocus').onclick = () => setFocusMode(false);
  document.addEventListener('keydown', handleKeydown);

  onAnnotationsChange(book => {
    // A highlight or a saved word is worth keeping: ask the browser not to clear the library.
    keepLibrary();
    if (book !== state.book) return;
    paintHighlights();
    renderNotebook();
    refreshHighlightButtons();
  });
}

async function loadLibrary() {
  await openDatabase({
    onBlocked: () => toast('Close other Margin tabs to finish updating your library.'),
  });
  const books = await loadBooks();
  const missing = missingStarterBooks(books);
  if (!books.some(book => book.id === SAMPLE_BOOK_ID)) missing.unshift(createSampleBook());
  for (const book of missing) {
    await saveBook(book);
    books.push(book);
  }
  state.books = sortBooks(books);
}

async function start() {
  applyTheme(preferences.get('theme'));
  initControls();
  try {
    await loadLibrary();
  } catch (error) {
    console.error(error);
    $('paper').textContent = 'Browser storage is unavailable. Enable site storage and reload to use your reading library.';
    return;
  }
  const lastOpened = preferences.get('last');
  await openBook(state.books.some(book => book.id === lastOpened) ? lastOpened : SAMPLE_BOOK_ID);
  // After the book is up, so saving the app for offline use never slows the first page.
  initOffline();
}

start();
