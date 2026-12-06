/** The notebook drawer: the open book's highlights with thoughts, and saved words. */

import { $, downloadText, escapeHtml } from './dom.js';
import { closeDrawers, openDrawer } from './drawers.js';
import { byReadingOrder, notebookFilename, notebookToMarkdown } from './notebook-markdown.js';
import { goToPage } from './reader.js';
import { notifyAnnotationsChanged, persist, state } from './state.js';

/** 'notes' (highlights) or 'words'; also the book property each tab lists. */
let activeTab = 'notes';

const EMPTY_MESSAGES = {
  notes: 'Select text to highlight it.',
  words: 'Double-click a word to translate and save it.',
};

export function openNotebook() {
  renderNotebook();
  openDrawer('notesPanel');
}

export function renderNotebook() {
  const book = state.book;
  if (!book) return;
  $('notecount').textContent = book.notes.length;
  for (const tab of ['notes', 'words']) {
    $(`${tab}Tab`).classList.toggle('active', tab === activeTab);
    $(`${tab}Tab`).setAttribute('aria-pressed', String(tab === activeTab));
  }

  const entries = [...book[activeTab]].sort(byReadingOrder);
  $('notes').innerHTML = entries.length
    ? entries.map(activeTab === 'notes' ? highlightEntry : wordEntry).join('')
    : `<p class="empty">${EMPTY_MESSAGES[activeTab]}</p>`;
}

function highlightEntry(note) {
  return `<div class="note">
    <blockquote dir="auto">${escapeHtml(note.text)}</blockquote>
    <textarea dir="auto" aria-label="Your thought about this highlight" placeholder="In your own words…" data-note="${escapeHtml(note.id)}">${escapeHtml(note.note ?? '')}</textarea>
    ${entryActions(note, 'highlight')}
  </div>`;
}

function wordEntry(word) {
  return `<div class="note">
    <blockquote dir="auto">${escapeHtml(word.text)}</blockquote>
    <p dir="auto">${escapeHtml(word.meaning)}</p>
    ${entryActions(word, 'word')}
  </div>`;
}

function entryActions(entry, noun) {
  return `<button data-jump="${Number(entry.page)}">Page ${Number(entry.page)} ↗</button>`
    + `<button data-delete="${escapeHtml(entry.id)}" aria-label="Remove saved ${noun}">Remove</button>`;
}

async function removeEntry(id) {
  const book = state.book;
  const list = activeTab;
  const removed = book[list].find(entry => entry.id === id);
  if (!removed) return;
  book[list] = book[list].filter(entry => entry.id !== id);
  if (!(await persist(book))) book[list].push(removed);
  notifyAnnotationsChanged(book);
}

async function saveThought(textarea) {
  const note = state.book.notes.find(item => item.id === textarea.dataset.note);
  if (!note) return;
  note.note = textarea.value;
  await persist();
}

function exportNotebook() {
  const book = state.book;
  if (book) downloadText(notebookFilename(book.title), notebookToMarkdown(book));
}

function showTab(tab) {
  activeTab = tab;
  renderNotebook();
}

export function initNotebook() {
  $('notesTab').onclick = () => showTab('notes');
  $('wordsTab').onclick = () => showTab('words');
  $('export').onclick = exportNotebook;

  const list = $('notes');
  list.addEventListener('click', event => {
    const jump = event.target.closest('[data-jump]');
    const remove = event.target.closest('[data-delete]');
    if (jump) {
      closeDrawers();
      goToPage(Number(jump.dataset.jump));
    }
    if (remove) removeEntry(remove.dataset.delete);
  });
  // `change` fires when the textarea loses focus after an edit.
  list.addEventListener('change', event => {
    if (event.target.matches('textarea[data-note]')) saveThought(event.target);
  });
}
