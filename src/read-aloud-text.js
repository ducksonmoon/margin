/**
 * What read aloud speaks: the sentences on a page and where they are, and
 * which of the device's voices sound most natural. Kept apart from the
 * player so it can be tested without a browser.
 */

/** Long sentences are spoken in parts: some network voices stop after about 15 seconds. */
const MAX_UTTERANCE = 200;
/** Text in different blocks is never read as one sentence. */
const BLOCKS = 'p, h1, h2, h3, h4, h5, h6, li, dt, dd, blockquote, pre, figcaption, caption, td, th, div';
/** A piece ending like this is not the end of a sentence ("Mr. Bennet", "J. Watson"). */
const ABBREVIATION = /(?:^|[\s“"‘'([])(?:Mr|Mrs|Ms|Mx|Dr|St|Mt|Prof|Sr|Jr|Capt|Col|Gen|Gov|Lt|Rev|Hon|Sgt|Fr|No|Vol|Fig|vs|[A-Z])\.$/;
/**
 * One Persian or Arabic letter and a full stop is an initial ("ج. ک.
 * رولینگ") or part of an abbreviation ("ه.ش."), never a sentence's end.
 */
const ARABIC_INITIAL = /(?:^|[\s«"(.])(?=\p{L})\p{Script=Arabic}\.$/u;

const segmenters = new Map();

function segmenterFor(lang) {
  if (!globalThis.Intl?.Segmenter) return null;
  if (!segmenters.has(lang)) {
    let segmenter;
    try {
      segmenter = new Intl.Segmenter(lang, { granularity: 'sentence' });
    } catch {
      segmenter = new Intl.Segmenter('en', { granularity: 'sentence' });
    }
    segmenters.set(lang, segmenter);
  }
  return segmenters.get(lang);
}

/**
 * Splits text into the parts to speak, as `{ start, end }` offsets into it:
 * sentences, rejoined after abbreviations, trimmed, and split again at a
 * comma or space when too long for one utterance.
 */
export function splitSentences(text, lang = 'en') {
  const segmenter = segmenterFor(lang);
  const pieces = segmenter
    ? [...segmenter.segment(text)].map(({ index, segment }) => ({ start: index, end: index + segment.length }))
    : [...text.matchAll(/[^.!?؟…]+(?:[.!?؟…]+["'”’)\]»]*|$)\s*/g)].map(({ index, 0: match }) => ({ start: index, end: index + match.length }));

  const sentences = [];
  for (const piece of pieces) {
    const previous = sentences.at(-1);
    const ending = previous && text.slice(previous.start, previous.end).trimEnd();
    if (previous && (ABBREVIATION.test(ending) || ARABIC_INITIAL.test(ending))) previous.end = piece.end;
    else sentences.push({ ...piece });
  }
  return sentences
    .map(sentence => trim(text, sentence))
    .filter(({ start, end }) => /[\p{L}\p{N}]/u.test(text.slice(start, end)))
    .flatMap(sentence => splitLong(text, sentence));
}

function trim(text, { start, end }) {
  while (start < end && /\s/.test(text[start])) start++;
  while (end > start && /\s/.test(text[end - 1])) end--;
  return { start, end };
}

function splitLong(text, { start, end }) {
  const parts = [];
  while (end - start > MAX_UTTERANCE) {
    const window = text.slice(start, start + MAX_UTTERANCE);
    let cut = 0;
    // Persian and Arabic have a comma and a semicolon of their own.
    for (const match of window.matchAll(/[,;:—–)،؛](?=\s)/g)) cut = match.index + 1;
    if (cut < MAX_UTTERANCE / 3) cut = window.lastIndexOf(' ');
    if (cut < MAX_UTTERANCE / 3) cut = MAX_UTTERANCE;
    parts.push(trim(text, { start, end: start + cut }));
    start = trim(text, { start: start + cut, end }).start;
  }
  parts.push({ start, end });
  return parts;
}

/** A footnote number, which would interrupt the sentence it marks. */
function isNoteMarker(node, root) {
  const sup = node.parentElement?.closest('sup');
  return Boolean(sup && root.contains(sup) && (sup.closest('a[data-link-page]') || sup.querySelector('a[data-link-page]')));
}

/**
 * The sentences on a page, in reading order: `{ text, start, end, range }`,
 * where start and end are offsets into the page's text, as highlights use,
 * and range covers the sentence on the page.
 */
export function readableSentences(root, lang) {
  // Group the page's text by block; each group remembers where its
  // characters came from, so a sentence can be found on the page again.
  const blocks = [];
  let block = null;
  let owner = null;
  let position = 0;
  // The root may be a page not shown yet, in a document of its own.
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.nodeType !== Node.TEXT_NODE) {
      // A line break separates words, as in PDF text and poems.
      if (node.localName === 'br' && block) block.text += ' ';
      continue;
    }
    const container = node.parentElement.closest(BLOCKS);
    const nodeOwner = container && root.contains(container) ? container : root;
    if (nodeOwner !== owner) {
      owner = nodeOwner;
      block = { text: '', runs: [] };
      blocks.push(block);
    }
    if (!isNoteMarker(node, root)) {
      block.runs.push({ at: block.text.length, length: node.data.length, node, offset: position });
      block.text += node.data;
    }
    position += node.data.length;
  }

  return blocks.flatMap(({ text, runs }) => splitSentences(text, lang).map(({ start, end }) => {
    const first = runs.find(run => run.at + run.length > start);
    const last = runs.findLast(run => run.at < end);
    const startPoint = Math.max(0, start - first.at);
    const endPoint = Math.min(end, last.at + last.length) - last.at;
    const range = root.ownerDocument.createRange();
    range.setStart(first.node, startPoint);
    range.setEnd(last.node, endPoint);
    return {
      text: text.slice(start, end).replace(/\s+/g, ' '),
      start: first.offset + startPoint,
      end: last.offset + endPoint,
      range,
    };
  }));
}

/** Higher for voices that sound more natural. */
function voiceScore(voice) {
  let score = 0;
  if (/\b(natural|neural)\b/i.test(voice.name)) score += 8;
  if (/\b(premium|enhanced)\b|siri/i.test(voice.name)) score += 7;
  if (/google/i.test(voice.name)) score += 4;
  if (!voice.localService) score += 2;
  if (voice.default) score += 1;
  return score;
}

/** A neural, premium or network voice, rather than a robotic one. */
export const soundsNatural = voice => voiceScore(voice) >= 4;

export const baseLanguage = lang => (lang ?? '').toLowerCase().split(/[-_]/)[0];

/** The device's voices for a language, most natural first. */
export function voicesFor(lang, voices) {
  return voices
    .filter(voice => baseLanguage(voice.lang) === baseLanguage(lang))
    .sort((a, b) => voiceScore(b) - voiceScore(a) || a.name.localeCompare(b.name));
}
