/** The library drawer: the reader's books, adding new ones and removing them. */

import { $, escapeHtml, toast } from './dom.js';
import { openDrawer } from './drawers.js';
import { createBookFromFile, fileExtension, MAX_BOOK_BYTES, SUPPORTED_EXTENSIONS } from './import/index.js';
import { openBook } from './reader.js';
import { SAMPLE_BOOK_ID } from './sample-book.js';
import { rememberRemoved, STARTER_BOOKS } from './starter-books.js';
import { state } from './state.js';
import { addBook, deleteBook } from './storage.js';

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
  const confirmed = confirm(`Remove “${book.title}” from your library?\n\nIts highlights, notes and saved words will be deleted. Export the notebook first to keep them.`);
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

export function initLibrary() {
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
