/**
 * A PDF page's text in reading order, for the text layer that selection,
 * highlights, translation and read aloud all use.
 *
 * PDF.js gives the text as items, in the order the PDF draws them. Many
 * Persian and Arabic PDFs, from older Word exports, pdfFactory or Chrome's
 * printing, draw each line, or each piece of one, from left to right: the
 * words, or even the letters, of a right-to-left line come out backwards
 * ("اجتماعی تامین قانون" for "قانون تامین اجتماعی"). Their letters are often
 * the joined shapes (Unicode's presentation forms, such as ﺑ ﺴ ﻤ ﻪ) rather
 * than the letters themselves, which translation does not understand, and
 * PDF.js leaves out some spaces between right-to-left words.
 *
 * Each right-to-left line is put in reading order: its items from right to
 * left, a run of left-to-right text inside it (a number, an English word)
 * keeping its own order. A space goes where words stand apart with none
 * between them, and joined shapes become plain letters. The text layer
 * places every item where the page draws it, so nothing moves on screen.
 *
 * Highlights are stored as offsets into this text, so a line that already
 * reads right, as in any left-to-right PDF, is left exactly as it was.
 */

import { textDirection } from './direction.js';

/** Unicode's presentation forms of Arabic letters and ligatures (not its isolated vowel marks). */
const PRESENTATION_FORMS = /[ﭐ-﷿ﺀ-ﻼ]+/g;
/** A letter of a right-to-left script, the kashida (ـ, which stretches Arabic letters) included. */
const RTL_LETTER = /(?=\p{L})[\p{scx=Arabic}\p{scx=Hebrew}\p{scx=Syriac}\p{scx=Thaana}\p{scx=Nko}]/u;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
/** A gap wider than this, times the font size, is a space between words; PDF.js uses about the same. */
const SPACE_GAP = 0.1;

const left = item => item.transform[4];
const right = item => item.transform[4] + item.width;
const plainLetters = text => text.replace(PRESENTATION_FORMS, forms => forms.normalize('NFKC'));

/**
 * `items` (PDF.js text content items) with every right-to-left line in
 * reading order. Lines end where PDF.js marks an end of line.
 */
export function inReadingOrder(items) {
  // A line with more English than Persian in it is still right to left on a Persian page.
  const persianPage = textDirection(items.map(item => item.str ?? '').join(''), { margin: 1 }) === 'rtl';
  const result = [];
  let line = [];
  const endLine = () => {
    result.push(...lineInOrder(line, persianPage));
    line = [];
  };
  for (const item of items) {
    // Marked content, and PDF.js's empty items that end a line, stay where they are.
    if (item.str === undefined || (item.hasEOL && !item.str)) {
      endLine();
      result.push(item);
      continue;
    }
    line.push(item);
    if (item.hasEOL) endLine();
  }
  endLine();
  return result;
}

function lineInOrder(line, persianPage) {
  const text = line.map(item => item.str).join('');
  const rightToLeftLine = textDirection(text, { margin: 1 }) === 'rtl' || (persianPage && RTL_LETTER.test(text));
  if (!rightToLeftLine) return line;

  // Only a straight line can be ordered by where its items stand.
  const baseline = line[0].transform[5];
  const tolerance = Math.max(...line.map(item => item.height)) / 2;
  const straight = line.every(item => !item.transform[1] && !item.transform[2] && Math.abs(item.transform[5] - baseline) <= tolerance);
  const centre = item => left(item) + item.width / 2;
  // Spaces go between neighbours on the page, before runs are turned around.
  const { items: ordered, leftToRight } = straight
    ? rightToLeft(withSpaces([...line].sort((a, b) => centre(b) - centre(a))))
    : { items: line, leftToRight: new Set() };

  PRESENTATION_FORMS.lastIndex = 0;
  const changed = ordered.length !== line.length || ordered.some((item, index) => item !== line[index]) || PRESENTATION_FORMS.test(text);
  if (!changed) return line;
  const ended = line.some(item => item.hasEOL);
  const flipBrackets = straight && mirroredBrackets(ordered, leftToRight);
  return ordered.map((item, index) => {
    let str = plainLetters(item.str).replace(/\s+(?=\p{M})/gu, '');
    if (flipBrackets && !leftToRight.has(item) && !LETTER_OR_DIGIT.test(str)) str = str.replace(/[()[\]{}]/g, bracket => MIRROR[bracket]);
    return { ...item, str, hasEOL: ended && index === ordered.length - 1 };
  });
}

/** 'rtl', 'letters' (a left-to-right script), 'number', or 'neutral' (spaces, punctuation). */
function kind(text) {
  if (RTL_LETTER.test(text)) return 'rtl';
  if (/\p{L}/u.test(text)) return 'letters';
  return /\p{N}/u.test(text) ? 'number' : 'neutral';
}
const PERCENT = /^[%\u066a\u2030]$/;

/**
 * `items`, which run from right to left, with each run of left-to-right
 * text turned to read from left to right; and the items in those runs. As
 * in Unicode's bidirectional algorithm, words in a left-to-right script take
 * the spaces, punctuation and numbers between them into their run, but
 * spaced punctuation between two numbers stays with the right-to-left line.
 */
function rightToLeft(items) {
  const result = [];
  const leftToRight = new Set();
  for (let index = 0; index < items.length;) {
    const start = kind(items[index].str);
    if (start !== 'letters' && start !== 'number') {
      result.push(items[index++]);
      continue;
    }
    let last = index;
    if (start === 'letters') {
      for (let next = index + 1; next < items.length && kind(items[next].str) !== 'rtl'; next++) {
        if (kind(items[next].str) !== 'neutral') last = next;
      }
    } else {
      // Digits drawn apart, and punctuation between digits with no space
      // (1354/4/3, 2.5, 12-15), make one number.
      for (let next = index + 1; next < items.length; next++) {
        const { str } = items[next];
        if (kind(str) === 'number') last = next;
        else if (kind(str) !== 'neutral' || /\s/.test(str) || kind(items[next + 1]?.str ?? '') !== 'number') break;
      }
    }
    const run = items.slice(index, last + 1);
    // A percent sign drawn against a number's right side is part of it.
    if (start === 'number' && PERCENT.test(result.at(-1)?.str ?? '')) run.unshift(result.pop());
    run.reverse();
    result.push(...run);
    for (const item of run) leftToRight.add(item);
    index = last + 1;
  }
  return { items: result, leftToRight };
}

const MIRROR = { '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{' };

/**
 * Whether the line's brackets are the shapes drawn rather than the
 * characters meant: a PDF that draws right to left text in visual order
 * draws an opening bracket as ")", so the first bracket reads as closing.
 */
function mirroredBrackets(items, leftToRight) {
  for (const item of items) {
    if (leftToRight.has(item)) continue;
    const bracket = item.str.match(/[()[\]{}]/)?.[0];
    if (bracket) return ')]}'.includes(bracket);
  }
  return false;
}

/** A space item wherever two neighbours stand apart with no space between them. */
function withSpaces(items) {
  const result = [];
  for (const item of items) {
    const previous = result.at(-1);
    // A vowel mark or hamza drawn on its own belongs to the letter before it.
    if (previous?.str && item.str && !/\s$/.test(previous.str) && !/^[\s\p{M}]/u.test(item.str)) {
      // The gap between them, whichever side of the other each stands.
      const [first, second] = left(previous) < left(item) ? [previous, item] : [item, previous];
      const gap = left(second) - right(first);
      if (gap > SPACE_GAP * Math.max(previous.height, item.height)) {
        const transform = [...previous.transform];
        transform[4] = right(first);
        result.push({ str: ' ', dir: 'ltr', width: gap, height: 0, transform, fontName: previous.fontName, hasEOL: false });
      }
    }
    result.push(item);
  }
  return result;
}
