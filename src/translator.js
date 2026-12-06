/**
 * Client for the MyMemory translation service. Only the selected text is
 * sent. The service is free, with daily limits per address.
 */

import { languageDirection } from './direction.js';

const ENDPOINT = 'https://api.mymemory.translated.net/get';
/** MyMemory rejects queries longer than this. */
const MAX_QUERY_BYTES = 500;
const TIMEOUT_MS = 15000;

/** Results for this session, keyed by language pair and text. */
const cache = new Map();

export const exceedsLengthLimit = text => new TextEncoder().encode(text).length > MAX_QUERY_BYTES;

export const isRightToLeft = language => languageDirection(language) === 'rtl';

/** Resolves with the translation of `text`; rejects if none is available. */
export async function translateText(text, source, target) {
  const key = `${source}|${target}|${text}`;
  if (cache.has(key)) return cache.get(key);

  const query = `q=${encodeURIComponent(text)}&langpair=${encodeURIComponent(`${source}|${target}`)}`;
  const response = await fetch(`${ENDPOINT}?${query}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  const data = await response.json();
  const translated = data?.responseData?.translatedText;
  if (!response.ok || Number(data.responseStatus) !== 200 || !translated) {
    throw new Error('Translation unavailable');
  }

  const meaning = decodeEntities(translated);
  // Error notices sometimes arrive as "translations" made only of symbols.
  if (!/\p{L}/u.test(meaning)) throw new Error('No usable translation');
  cache.set(key, meaning);
  return meaning;
}

/** MyMemory returns HTML entities such as &#39; inside its plain-text results. */
function decodeEntities(text) {
  return new DOMParser().parseFromString(text, 'text/html').documentElement.textContent;
}
