/** Turns a file the reader picked into a library book. */

import { countPdfPages } from '../pdf.js';
import { parseEpub } from './epub.js';
import { textToPages } from './text.js';

export const SUPPORTED_EXTENSIONS = ['pdf', 'epub', 'txt', 'md'];
export const MAX_BOOK_BYTES = 100 * 1024 * 1024;

export function fileExtension(filename) {
  return filename.split('.').pop().toLowerCase();
}

/**
 * Reads a PDF, EPUB, text or Markdown file. Resolves with the new book's
 * record and its content, ready for storage.addBook.
 */
export async function createBookFromFile(file) {
  const kind = fileExtension(file.name);
  const data = await file.arrayBuffer();
  const book = {
    id: crypto.randomUUID(),
    title: file.name.replace(/\.[^.]+$/, ''),
    kind,
    page: 1,
    total: 0,
    notes: [],
    words: [],
    addedAt: Date.now(),
  };

  let content;
  if (kind === 'pdf') {
    book.total = await countPdfPages(data);
    content = data;
  } else if (kind === 'epub') {
    const epub = parseEpub(data);
    book.title = epub.title || book.title;
    content = epub.pages;
  } else {
    content = textToPages(new TextDecoder().decode(data), { markdown: kind === 'md' });
  }
  if (kind !== 'pdf') book.total = content.length;

  return { book, content };
}
