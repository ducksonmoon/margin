/** Application state shared by the reader's modules. */

import { toast } from './dom.js';
import { saveBook } from './storage.js';

export const state = {
  /** Records of every book in the library, in display order. */
  books: [],
  /** The open book's record (one of `books`). */
  book: null,
  /** HTML pages of the open book, when it is not a PDF. */
  pages: null,
  /** Images of the open EPUB, as Blobs keyed by their path in the book. */
  resources: {},
  /** PDF.js document of the open book, when it is a PDF. */
  pdf: null,
  /**
   * The language and direction the open book's pages are shown in (see
   * direction.js): what the book declares, unless its text clearly says
   * otherwise. `lang` is null when unknown; both are null for PDFs, whose
   * text layer PDF.js lays out itself.
   */
  lang: null,
  dir: null,
  /**
   * The passage the reader has selected:
   * `{ bookId, page, start, end, text, rect }`, where start and end are
   * character offsets in the page's text and rect is its screen position,
   * with the direction of the text where it starts.
   */
  selection: null,
};

/**
 * Saves a book's record. Resolves with whether it worked; failures are shown
 * to the reader, so callers only need to undo their in-memory change.
 */
export async function persist(book = state.book) {
  try {
    await saveBook(book);
    return true;
  } catch (error) {
    console.error(error);
    toast('Could not save. Browser storage may be full. Export your notebook.');
    return false;
  }
}

const annotationListeners = [];

/** Calls `listener(book)` whenever a book's highlights or saved words change. */
export function onAnnotationsChange(listener) {
  annotationListeners.push(listener);
}

export function notifyAnnotationsChanged(book) {
  for (const listener of annotationListeners) listener(book);
}
