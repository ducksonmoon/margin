/**
 * Which way a book's text runs, and in which language it is written.
 *
 * Persian, Arabic, Urdu, Hebrew and other right-to-left scripts read right
 * to left. A book's direction comes from its text's script when that is
 * clear, then from what the book declares (an EPUB's markup or language),
 * so a Persian text file, which declares nothing, still reads right to left.
 * Each block can then differ from the book, like an English quotation in a
 * Persian book.
 *
 * Only `dir` and `lang` attributes are set: the page's text never changes,
 * so highlights, which are stored as offsets into it, stay in place.
 */

import { baseLanguage } from './read-aloud-text.js';

/** Scripts written right to left, as ISO 15924 codes. */
const RTL_SCRIPTS = new Set(['Arab', 'Aran', 'Hebr', 'Syrc', 'Thaa', 'Nkoo', 'Samr', 'Mand', 'Adlm', 'Rohg', 'Yezi', 'Mend']);

/** Tags that name no particular language: undetermined, multiple, no linguistic content, uncoded. */
const NO_LANGUAGE = new Set(['und', 'mul', 'zxx', 'mis']);

const LETTER = /\p{L}/gu;
/** A letter of a right-to-left script. Digits and vowel marks are not letters, so they do not count. */
const RTL_LETTER = /(?=\p{L})[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Samaritan}\p{Script=Mandaic}]/gu;
const ARABIC_SCRIPT = /(?=\p{L})\p{Script=Arabic}/gu;
const HEBREW_SCRIPT = /\p{Script=Hebrew}/u;

/** Letters only Urdu uses: ٹ ڈ ڑ ں ھ ہ ے. */
const URDU_LETTERS = /[ٹڈڑںھہے]/g;
/** Letters Persian has and Arabic lacks: پ چ ژ گ. */
const PERSIAN_LETTERS = /[پچژگ]/g;
/** Persian's forms of kaf and yeh: ک ی. */
const PERSIAN_FORMS = /[کی]/g;
/** Arabic's forms of kaf and yeh, and its teh marbuta and alef maksura: ك ي ة ى. */
const ARABIC_FORMS = /[كيةى]/g;

/** Text in different blocks can run in different directions. */
const BLOCKS = 'p, h1, h2, h3, h4, h5, h6, li, dt, dd, blockquote, pre, figcaption, caption, td, th, div';

/** Pages and characters per page read to find a book's direction: enough to see past a title page. */
const SAMPLE_PAGES = 8;
const SAMPLE_CHARACTERS = 2000;

const count = (text, pattern) => text.match(pattern)?.length ?? 0;

/**
 * 'rtl' or 'ltr' for the direction a language is written in, or null when
 * the tag names no known language. Works for regional and script variants
 * (fa-IR, az-Arab) and ISO 639-2 codes (per, ara).
 */
export function languageDirection(language) {
  const tag = String(language ?? '').trim().replace(/_/g, '-');
  if (!tag || NO_LANGUAGE.has(baseLanguage(tag)) || !globalThis.Intl?.Locale) return null;
  let script;
  try {
    script = new Intl.Locale(tag).maximize().script;
  } catch {
    return null;
  }
  if (!script) return null;
  return RTL_SCRIPTS.has(script) ? 'rtl' : 'ltr';
}

/**
 * 'rtl' or 'ltr' when the letters of one direction outnumber the other's
 * by more than `margin` to one, else null. Digits, punctuation and spaces
 * have no direction of their own.
 */
export function textDirection(text, { margin = 2 } = {}) {
  const rtl = count(text, RTL_LETTER);
  const ltr = count(text, LETTER) - rtl;
  if (rtl > ltr * margin) return 'rtl';
  if (ltr > rtl * margin) return 'ltr';
  return null;
}

/**
 * The language of text that is mostly in a right-to-left script: Persian,
 * Arabic, Urdu or Hebrew. Null for anything else, whose language its
 * script does not tell (English, French and German share one).
 */
export function guessLanguage(text) {
  if (textDirection(text, { margin: 1 }) !== 'rtl') return null;
  const arabicScript = count(text, ARABIC_SCRIPT);
  if (!arabicScript) return HEBREW_SCRIPT.test(text) ? 'he' : null;
  if (count(text, URDU_LETTERS) >= arabicScript * 0.02) return 'ur';
  // Persian typed on an Arabic keyboard has Arabic's kaf and yeh, but still پ چ ژ گ.
  const persian = count(text, PERSIAN_LETTERS) * 5 + count(text, PERSIAN_FORMS);
  return persian >= count(text, ARABIC_FORMS) ? 'fa' : 'ar';
}

/**
 * The language and direction to show a book in: `{ lang, dir }`. `language`
 * and `direction` are what the book declares (EPUB metadata and markup, or
 * the language found when a text file was imported) and `text` a sample of
 * its pages. Text that is clearly in one direction decides, as when a
 * converter left a Persian EPUB's language at English; the declarations
 * decide when the text is mixed. `lang` is null when nothing tells it.
 */
export function bookDirection({ language, direction, text = '' }) {
  const declared = ['rtl', 'ltr'].includes(direction) ? direction : null;
  const dir = textDirection(text)
    ?? declared
    ?? languageDirection(language)
    ?? textDirection(text, { margin: 1 })
    ?? 'ltr';
  const named = language && !NO_LANGUAGE.has(baseLanguage(language)) ? language : null;
  const namedDir = languageDirection(named);
  // A declared language written the other way from the text gives way to a guess from the text.
  const lang = named && (!namedDir || namedDir === dir) ? named : guessLanguage(text);
  return { lang: lang || null, dir };
}

/** Text from pages spread through a book, so a title or copyright page in another language does not decide. */
export function sampleText(pages) {
  const template = document.createElement('template');
  const step = Math.max(1, pages.length / SAMPLE_PAGES);
  let text = '';
  for (let index = 0; index < pages.length; index += step) {
    template.innerHTML = pages[Math.floor(index)];
    text += `${template.content.textContent.slice(0, SAMPLE_CHARACTERS)}\n`;
  }
  return text;
}

/**
 * The text that decides a block's direction: its own, without that of
 * blocks inside it, or all of it for a block that only holds other blocks,
 * such as a quotation made of paragraphs.
 */
function deciding(block) {
  let own = '';
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    if (walker.currentNode.parentElement.closest(BLOCKS) === block) own += walker.currentNode.data;
  }
  return /\p{L}/u.test(own) ? own : block.textContent;
}

/**
 * Gives each block whose text clearly runs the other way from its
 * surroundings its own `dir`, like an English quotation in a Persian book.
 * Blocks whose text is mixed keep the direction around them. This counts
 * letters rather than using `dir="auto"`, which follows the first letter
 * alone: a Persian sentence that starts with an English name would be laid
 * out left to right. Directions the book declares itself are kept.
 */
export function markBlockDirections(root) {
  const marked = new Set();
  for (const block of root.querySelectorAll(BLOCKS)) {
    const source = block.closest('[dir]');
    if (source && source !== root && !marked.has(source) && root.contains(source)) continue;
    const inherited = source?.getAttribute('dir') ?? 'ltr';
    const dir = textDirection(deciding(block));
    if (dir && dir !== inherited) {
      block.setAttribute('dir', dir);
      marked.add(block);
    }
  }
}
