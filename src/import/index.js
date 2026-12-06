/** Turns a file the reader picked into a library book. */

import { guessLanguage, sampleText } from '../direction.js';
import { countPdfPages } from '../pdf.js';
import { coverThumbnail } from './cover.js';
import { parseEpub } from './epub.js';
import { textToPages } from './text.js';

export const SUPPORTED_EXTENSIONS = ['pdf', 'epub', 'txt', 'md'];
export const MAX_BOOK_BYTES = 100 * 1024 * 1024;

export function fileExtension(filename) {
  return filename.split('.').pop().toLowerCase();
}

/**
 * Reads a PDF, EPUB, text or Markdown file. Resolves with the new book's
 * record and its content, ready for storage.addBook. Content is the file
 * itself for PDFs, `{ pages, resources }` (HTML pages and their images) for
 * EPUBs, and an array of HTML pages for text.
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
    if (epub.author) book.author = epub.author;
    if (epub.language) book.language = epub.language;
    if (epub.direction) book.direction = epub.direction;
    const cover = await coverThumbnail(epub.cover);
    if (cover) book.cover = cover;
    book.total = epub.pages.length;
    content = { pages: epub.pages, resources: epub.resources };
  } else {
    content = textToPages(new TextDecoder().decode(data), { markdown: kind === 'md' });
    book.total = content.length;
    // Text declares no language, but its script shows right-to-left ones.
    const language = guessLanguage(sampleText(content));
    if (language) book.language = language;
  }

  return { book, content };
}
