/**
 * Classic books every library starts with, after the sample book. Both are
 * illustrated Project Gutenberg editions, public domain in the USA, shipped
 * in `books/` with a small cover picture each.
 *
 * Their records are added at startup, but each EPUB is downloaded and
 * imported only the first time it is opened, so a first visit stays light.
 * From then on the book lives in the library like one the reader added.
 */

import { parseEpub } from './import/epub.js';
import { preferences } from './storage.js';

export const STARTER_BOOKS = [
  {
    id: 'starter-alice',
    title: "Alice's Adventures in Wonderland",
    author: 'Lewis Carroll',
    file: 'books/alice-in-wonderland.epub',
    cover: 'books/alice-in-wonderland.jpg',
    total: 15,
  },
  {
    id: 'starter-pride',
    title: 'Pride and Prejudice',
    author: 'Jane Austen',
    file: 'books/pride-and-prejudice.epub',
    cover: 'books/pride-and-prejudice.jpg',
    total: 78,
  },
];

const starterOf = book => STARTER_BOOKS.find(starter => starter.id === book.id);
export const isStarterBook = book => starterOf(book) !== undefined;

/** The record of a starter book that has not been opened yet. */
export function createStarterBook(starter) {
  return {
    id: starter.id,
    title: starter.title,
    author: starter.author,
    language: 'en',
    kind: 'epub',
    cover: starter.cover,
    page: 1,
    total: starter.total,
    notes: [],
    words: [],
    addedAt: Date.now(),
  };
}

/** Starter books missing from `books`, unless the reader removed them. */
export function missingStarterBooks(books) {
  const removed = removedStarterIds();
  return STARTER_BOOKS
    .filter(starter => !removed.includes(starter.id) && !books.some(book => book.id === starter.id))
    .map(createStarterBook);
}

/** Remembers that the reader removed a starter book, so it is not added back. */
export function rememberRemoved(book) {
  if (!isStarterBook(book)) return;
  preferences.set('removed-starters', JSON.stringify([...new Set([...removedStarterIds(), book.id])]));
}

function removedStarterIds() {
  try {
    const removed = JSON.parse(preferences.get('removed-starters') ?? '[]');
    return Array.isArray(removed) ? removed : [];
  } catch {
    return [];
  }
}

const downloads = new Map();

/**
 * Downloads and imports a starter book's EPUB. Resolves with its content,
 * `{ pages, resources }`, ready to store. Opening the book again while it
 * downloads waits for the same download.
 */
export function downloadStarterBook(book) {
  const starter = starterOf(book);
  if (!downloads.has(starter.id)) {
    const download = (async () => {
      const response = await fetch(starter.file);
      if (!response.ok) throw new Error(`Could not download ${starter.file}: HTTP ${response.status}`);
      const { pages, resources } = parseEpub(await response.arrayBuffer());
      return { pages, resources };
    })();
    downloads.set(starter.id, download);
    download.finally(() => downloads.delete(starter.id)).catch(() => {});
  }
  return downloads.get(starter.id);
}
