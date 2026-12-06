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

/**
 * Smooths over what eSpeak reads badly in English books: titles and
 * initials do not end a sentence, chapter numbers are numbers, and "vs."
 * and "No. 5" are said in words. Other languages pass through unchanged.
 */
export function prepareText(text, lang) {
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
