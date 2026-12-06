/**
 * The library drawer: the reader's books, adding new ones and removing them,
 * and keeping the library safe: backing it up to a file, restoring it, and
 * saying how it is stored.
 */

import {
  backupFilename, BackupError, createBackup, formatBytes, lastBackupText, planRestore, readBackup,
} from './backup.js';
import { $, downloadFile, escapeHtml, toast } from './dom.js';
import { openDrawer } from './drawers.js';
import { createBookFromFile, fileExtension, MAX_BOOK_BYTES, SUPPORTED_EXTENSIONS } from './import/index.js';
import { worksOffline } from './offline.js';
import { openBook, renderPage } from './reader.js';
import { SAMPLE_BOOK_ID } from './sample-book.js';
import { rememberRemoved, STARTER_BOOKS } from './starter-books.js';
import { notifyAnnotationsChanged, state } from './state.js';
import {
  addBook, deleteBook, keepLibrary, loadContent, preferences, restoreBooks, storageStatus,
} from './storage.js';

/** The sample book first, then the starter books, then the reader's books in the order they were added. */
export function sortBooks(books) {
  const starterIds = STARTER_BOOKS.map(starter => starter.id);
  const group = book => (book.id === SAMPLE_BOOK_ID ? 0 : starterIds.includes(book.id) ? 1 : 2);
  const order = book => (group(book) === 1 ? starterIds.indexOf(book.id) : book.addedAt ?? 0);
  return [...books].sort((a, b) => group(a) - group(b) || order(a) - order(b) || a.title.localeCompare(b.title));
}

export function openLibrary() {
  renderLibrary();
  openDrawer('libraryPanel');
}

function renderLibrary() {
  $('count').textContent = state.books.length;
  $('library').innerHTML = state.books.map(libraryEntry).join('');
  showStorageStatus();
}

function libraryEntry(book) {
  const isSample = book.id === SAMPLE_BOOK_ID;
  const id = escapeHtml(book.id);
  const title = escapeHtml(book.title);
  const details = [
    isSample ? 'SAMPLE' : escapeHtml(book.kind.toUpperCase()),
    book.author ? escapeHtml(book.author) : '',
    `${book.page} / ${book.total}`,
  ].filter(Boolean).join(' · ');
  const cover = book.cover
    ? `<span class="cover has-image"><img src="${escapeHtml(book.cover)}" alt=""></span>`
    : `<span class="cover">${isSample ? 'm' : '▤'}</span>`;
  const removeButton = isSample
    ? ''
    : `<button class="book-remove" data-remove="${id}" aria-label="Remove ${title}" title="Remove from library">✕</button>`;
  return `<div class="book ${book.id === state.book?.id ? 'selected' : ''}">
    <button class="book-open" data-open="${id}">
      ${cover}
      <span><strong dir="auto">${title}</strong><small>${details}</small></span>
    </button>${removeButton}
  </div>`;
}

async function importFile(file) {
  const kind = fileExtension(file.name);
  if (!SUPPORTED_EXTENSIONS.includes(kind)) {
    toast('Choose a PDF, EPUB, text, or Markdown file.');
    return;
  }
  if (file.size > MAX_BOOK_BYTES) {
    toast('Please choose a book smaller than 100 MB.');
    return;
  }

  const button = $('import');
  button.disabled = true;
  button.textContent = 'Opening your book…';
  try {
    const { book, content } = await createBookFromFile(file);
    await addBook(book, content);
    state.books.push(book);
    keepLibrary();
    await openBook(book.id);
    toast('Your book is ready. Your place will be saved.');
  } catch (error) {
    console.error(error);
    toast('Could not import this book. Use an unlocked PDF, unprotected EPUB, or text file.');
  } finally {
    button.disabled = false;
    button.textContent = '＋ Add a book';
  }
}

async function removeBook(id) {
  const book = state.books.find(item => item.id === id);
  if (!book) return;
  const confirmed = confirm(`Remove “${book.title}” from your library?\n\nIts highlights, notes and saved words will be deleted. Back up your library first to keep them.`);
  if (!confirmed) return;

  try {
    await deleteBook(id);
  } catch (error) {
    console.error(error);
    toast('Could not remove this book. Try again.');
    return;
  }
  rememberRemoved(book);
  state.books = state.books.filter(item => item.id !== id);
  if (state.book?.id === id) await openBook(SAMPLE_BOOK_ID);
  renderLibrary();
  toast(`Removed “${book.title}”.`);
}

/** Says whether the browser will keep the library, how big it is, and when it was last backed up. */
async function showStorageStatus() {
  const { kept, bytes } = await storageStatus();
  const size = bytes ? ` (${formatBytes(bytes)})` : '';
  const offline = worksOffline() ? ', works offline' : '';
  const where = kept
    ? `Kept in this browser${size}${offline}.`
    : `Saved in this browser${size}${offline}. Browsers can clear site data, so keep a backup.`;
  $('storageStatus').textContent = `${where} Last backup: ${lastBackupText(Number(preferences.get('last-backup')))}.`;
}

/** Runs `work` with a drawer button showing that it is busy. */
async function whileBusy(button, label, work) {
  const idle = button.textContent;
  button.disabled = true;
  button.textContent = label;
  try {
    await work();
  } finally {
    button.disabled = false;
    button.textContent = idle;
  }
}

function backUpLibrary() {
  return whileBusy($('backup'), 'Backing up…', async () => {
    try {
      downloadFile(backupFilename(), await createBackup(state.books, loadContent));
    } catch (error) {
      console.error(error);
      toast('Could not back up your library. Try again.');
      return;
    }
    preferences.set('last-backup', String(Date.now()));
    showStorageStatus();
    toast('Backup saved. Keep the file somewhere safe, such as a cloud drive.');
  });
}

const counted = (count, noun) => `${count} ${noun}${count === 1 ? '' : 's'}`;

/** "Restored 2 books, 14 highlights, and 3 saved words." */
function restoredMessage(plan) {
  const parts = [
    plan.books && counted(plan.books, 'book'),
    plan.notes && counted(plan.notes, 'highlight'),
    plan.words && counted(plan.words, 'saved word'),
  ].filter(Boolean);
  if (parts.length) return `Restored ${new Intl.ListFormat('en').format(parts)}.`;
  return plan.changes.length ? 'Restored your places in your books.' : 'Your library already has everything in this backup.';
}

function restoreLibrary(file) {
  return whileBusy($('restore'), 'Restoring…', async () => {
    let plan;
    try {
      plan = planRestore(state.books, readBackup(new Uint8Array(await file.arrayBuffer())));
      if (plan.changes.length) await restoreBooks(plan.changes);
    } catch (error) {
      if (error instanceof BackupError) {
        toast(error.message);
      } else {
        console.error(error);
        toast('Could not restore this backup. Browser storage may be full.');
      }
      return;
    }
    await applyRestore(plan.changes);
    if (plan.changes.length) keepLibrary().then(showStorageStatus);
    toast(restoredMessage(plan));
  });
}

/** Brings the restored records into the open library, keeping the objects other modules hold. */
async function applyRestore(changes) {
  const open = state.book;
  const openPage = open?.page;
  let openChanged = false;
  for (const { book } of changes) {
    const current = state.books.find(item => item.id === book.id);
    if (!current) {
      state.books.push(book);
      continue;
    }
    Object.assign(current, book);
    if (current === open) openChanged = true;
  }
  state.books = sortBooks(state.books);
  renderLibrary();
  if (!openChanged) return;
  if (open.page !== openPage) await renderPage();
  notifyAnnotationsChanged(open);
}

export function initLibrary() {
  $('backup').onclick = backUpLibrary;
  $('restore').onclick = () => $('restoreFile').click();
  $('restoreFile').onchange = async event => {
    const [file] = event.target.files;
    event.target.value = '';
    if (file) await restoreLibrary(file);
  };
  $('import').onclick = () => $('file').click();
  $('file').onchange = async event => {
    const [file] = event.target.files;
    event.target.value = '';
    if (file) await importFile(file);
  };
  $('library').addEventListener('click', event => {
    const open = event.target.closest('[data-open]');
    const remove = event.target.closest('[data-remove]');
    if (open) openBook(open.dataset.open);
    if (remove) removeBook(remove.dataset.remove);
  });
}
