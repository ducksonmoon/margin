/**
 * Highlights are stored as character offsets into a page's text: the
 * concatenated text nodes of the page, or of the PDF text layer. Offsets
 * survive re-rendering at any zoom level, and painting them with the CSS
 * Custom Highlight API never modifies the page's DOM.
 */

import { $ } from './dom.js';
import { state } from './state.js';

const HIGHLIGHT_NAME = 'kept';
const LOOKUP_NAME = 'lookup';

/** The element whose text the offsets count: the PDF text layer, or the page. */
export function textRoot() {
  const paper = $('paper');
  return paper.querySelector('.textLayer') ?? paper;
}

/** Character offsets of `range` within the text of `root`. */
export function textOffsets(range, root) {
  const before = document.createRange();
  before.selectNodeContents(root);
  before.setEnd(range.startContainer, range.startOffset);
  const start = before.toString().length;
  return { start, end: start + range.toString().length };
}

/** A DOM range covering characters [start, end) of `root`'s text, or null. */
export function rangeFromOffsets(root, start, end) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let position = 0;
  let startPoint;
  let endPoint;
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const length = node.textContent.length;
    if (!startPoint && start <= position + length) startPoint = [node, Math.max(0, start - position)];
    if (end <= position + length) {
      endPoint = [node, Math.max(0, end - position)];
      break;
    }
    position += length;
  }
  if (!startPoint || !endPoint) return null;
  const range = document.createRange();
  range.setStart(...startPoint);
  range.setEnd(...endPoint);
  return range;
}

/** Identifies a passage; a selection and a highlight with the same key match. */
export function selectionKey(passage) {
  return passage ? [passage.bookId, passage.page, passage.start, passage.end].join(':') : '';
}

/** The saved highlight covering exactly this selection, if any. */
export function findHighlight(selection) {
  const owner = state.books.find(book => book.id === selection?.bookId);
  return owner?.notes.find(note => selectionKey(note) === selectionKey(selection));
}

/** Paints the open page's highlights. */
export function paintHighlights() {
  if (!CSS.highlights || !state.book) return;
  const root = textRoot();
  const ranges = state.book.notes
    .filter(note => note.page === state.book.page)
    .map(note => rangeFromOffsets(root, note.start, note.end))
    .filter(Boolean);
  CSS.highlights.set(HIGHLIGHT_NAME, new Highlight(...ranges));
}

export function clearHighlights() {
  CSS.highlights?.clear();
}

/** Marks a passage the reader is looking up, after a phone's selection of it is cleared. */
export function markLookup(passage) {
  const range = rangeFromOffsets(textRoot(), passage.start, passage.end);
  if (range && CSS.highlights) CSS.highlights.set(LOOKUP_NAME, new Highlight(range));
}

export function clearLookup() {
  CSS.highlights?.delete(LOOKUP_NAME);
}
