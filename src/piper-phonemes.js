/**
 * From text to the phoneme ids a Piper voice model reads. eSpeak NG writes
 * the phonemes; this file prepares the text for it and numbers its output
 * the way Piper does. Kept apart from the voice worker so it can be tested
 * without a browser.
 */

const PAD = '_';
const BOS = '^';
const EOS = '$';

/** Titles eSpeak would otherwise read as the end of a sentence ("mister. Darcy"). */
const TITLE = /\b(Mr|Mrs|Ms|Mx|Dr|St|Mt|Prof|Sr|Jr|Capt|Col|Gen|Gov|Lt|Rev|Hon|Sgt|Fr)\.(?=\s)/g;
/** An initial followed by another initial or a name: "J. R. R. Tolkien". Not "I", which ends sentences ("So did I. Then…"). */
const INITIAL = /\b([A-HJ-Z])\.(?=\s+[A-Z])/g;
/**
 * eSpeak reads "Chapter IV" as "chapter roman four". Only a heading-like
 * use is changed: a capitalized word, a numeral in capitals, and no
 * lowercase word after it ("the book I loved" stays as it is).
 */
const NUMBERED = /\b((?:Chapter|Book|Part|Volume|Act|Scene|Section|Canto|Stave|Lesson)|(?:CHAPTER|BOOK|PART|VOLUME|ACT|SCENE|SECTION|CANTO|STAVE|LESSON))(\s+)([IVXLC]+)\b(?=\s*(?:$|[^\sa-z]))/g;
const ROMAN = { I: 1, V: 5, X: 10, L: 50, C: 100 };

function romanToNumber(numeral) {
  const values = [...numeral.toUpperCase()].map(letter => ROMAN[letter]);
  return values.reduce((total, value, index) => total + (value < (values[index + 1] ?? 0) ? -value : value), 0);
}

const baseLanguage = lang => (lang ?? '').toLowerCase().split(/[-_]/)[0];

/** A digit as Persian text writes it: Latin, Persian, or Arabic-Indic. */
const DIGIT = '[0-9۰-۹٠-٩]';
const latinDigits = digits => digits.replace(/[۰-۹]/g, d => d.charCodeAt(0) - 0x06f0).replace(/[٠-٩]/g, d => d.charCodeAt(0) - 0x0660);
/**
 * A number from 1000 to 1999 on its own, such as a year: eSpeak reads ۱۳۵۷
 * as "yek hezâr o sisad…" ("one thousand…"), where a reader says "hezâr o
 * sisad…". Not part of a longer number, a decimal, a date or a time.
 */
const THOUSAND_AND = new RegExp(`(?<!${DIGIT}|${DIGIT}[.,/:٫٬])[1۱١](${DIGIT}{3})(?!${DIGIT}|[.,/:٫٬]${DIGIT})`, 'g');
/**
 * A number of thousands or more that ends in 001 to 099, such as ۲۰۲۴:
 * eSpeak says "do hezâr-o o bist-o chahâr", one "o" too many. Its thousands
 * and the rest are given apart. Not part of a decimal, a date or a time.
 */
const ZERO_HUNDREDS = new RegExp(`(?<!${DIGIT}|${DIGIT}[.,/:٫٬])([1-9۱-۹١-٩]${DIGIT}*)[0۰٠](${DIGIT}{2})(?!${DIGIT}|[.,/:٫٬]${DIGIT})`, 'g');
/** Abbreviations eSpeak would spell out letter by letter. */
const PERSIAN_ABBREVIATIONS = [
  [/(?<!\p{L})ه\.\s?ش(?:\.|(?!\p{L}))/gu, 'هجری شمسی'],
  [/(?<!\p{L})ه\.\s?ق(?:\.|(?!\p{L}))/gu, 'هجری قمری'],
  [/(?<!\p{L})ق\.\s?م(?:\.|(?!\p{L}))/gu, 'قبل از میلاد'],
];

/**
 * Smooths over what eSpeak reads badly in Persian: the thousands separator
 * (۱۲٬۵۰۰ was "twelve comma five hundred"), the decimal separator (۲٫۵ was
 * "two comma five"; it is "momayyez"), years, numbers such as ۲۰۲۴, and the
 * calendar abbreviations ه.ش. ه.ق. ق.م.
 */
function preparePersian(text) {
  let prepared = text
    .replace(new RegExp(`(${DIGIT})٬(?=${DIGIT})`, 'g'), '$1')
    .replace(new RegExp(`(${DIGIT})٫(?=${DIGIT})`, 'g'), '$1 ممیز ')
    // The damma makes eSpeak say "hezâr-o", as a reader does, not "hezâr va".
    .replace(THOUSAND_AND, (match, rest) => (Number(latinDigits(rest)) ? `هزارُ ${Number(latinDigits(rest))}` : 'هزار'))
    .replace(ZERO_HUNDREDS, (match, thousands, rest) => (Number(latinDigits(rest)) ? `${latinDigits(thousands)}000 ُ${Number(latinDigits(rest))}` : match));
  for (const [abbreviation, words] of PERSIAN_ABBREVIATIONS) prepared = prepared.replace(abbreviation, words);
  return prepared;
}

/**
 * Smooths over what eSpeak reads badly: in English books, titles and
 * initials do not end a sentence, chapter numbers are numbers, and "vs."
 * and "No. 5" are said in words; in Persian, see preparePersian. Other
 * languages pass through unchanged.
 */
export function prepareText(text, lang) {
  if (baseLanguage(lang) === 'fa') return preparePersian(text);
  if (baseLanguage(lang) !== 'en') return text;
  return text
    .replace(TITLE, '$1')
    .replace(INITIAL, '$1')
    .replace(NUMBERED, (match, word, space, numeral) => {
      const number = romanToNumber(numeral);
      return number > 0 ? `${word}${space}${number}` : match;
    })
    .replace(/\bvs\.(?=\s)/g, 'versus')
    .replace(/\bNo\.(?=\s*\d)/g, 'number');
}

/**
 * Piper's phoneme ids for a list of phonemes, one character each as eSpeak
 * writes them: the voice's vowel clusters ("a" + "ɪ") are merged first
 * (voices trained with Piper 1.5 and later have them), then each phoneme
 * the voice knows is followed by a pad, between start and end markers.
 */
export function phonemeIds(phonemes, config) {
  const map = config.phoneme_id_map;
  const clusters = (config.vowel_clusters ?? []).map(cluster => cluster.join('')).filter(cluster => cluster in map);
  const longest = Math.max(0, ...(config.vowel_clusters ?? []).map(cluster => cluster.length));

  const merged = [];
  for (let i = 0; i < phonemes.length; i++) {
    // eSpeak runs sentences together ("ast?emruz"); Piper would read them one by one.
    if (/^[.?!]$/.test(merged.at(-1) ?? '') && !/^[\s.?!,;:]$/.test(phonemes[i])) merged.push(' ');
    let match = null;
    for (let length = Math.min(longest, phonemes.length - i); length > 1 && !match; length--) {
      const candidate = phonemes.slice(i, i + length).join('');
      if (clusters.includes(candidate)) match = { candidate, length };
    }
    if (match) {
      merged.push(match.candidate);
      i += match.length - 1;
    } else {
      merged.push(phonemes[i]);
    }
  }

  const ids = [...map[BOS], ...map[PAD]];
  for (const phoneme of merged) {
    if (map[phoneme]) ids.push(...map[phoneme], ...map[PAD]);
  }
  ids.push(...map[EOS]);
  return ids;
}
