/**
 * The natural voices Margin offers: Piper voice models that run in the
 * browser, for devices whose own voices sound robotic or that have no voice
 * for a book's language (most devices have none for Persian).
 *
 * Each voice is downloaded once, when the reader first chooses it, from
 * Piper's voice repository on Hugging Face, pinned to one revision. Only
 * voices whose recordings and models allow any use, including commercial
 * use, are listed: public domain, CC0 and CC BY.
 *
 * Kept apart from the player so the choice of voice can be tested without
 * a browser.
 */

const REVISION = 'a6a610ca99eea18a5730d7db5b46ad129b80d5ac';
const REPOSITORY = `https://huggingface.co/rhasspy/piper-voices/resolve/${REVISION}/`;

/**
 * `id` is the voice's name in the Piper repository; `size` is the model's
 * size in bytes, shown before the reader downloads it.
 */
export const NATURAL_VOICES = [
  { id: 'en_US-kristin-medium', name: 'Kristin', lang: 'en', accent: 'US', size: 63531379, license: 'Public domain (LibriVox recordings)' },
  { id: 'en_US-norman-medium', name: 'Norman', lang: 'en', accent: 'US', size: 63531379, license: 'Public domain (LibriVox recordings)' },
  { id: 'en_GB-cori-medium', name: 'Cori', lang: 'en', accent: 'UK', size: 63221984, license: 'CC BY 4.0: Cori Samuel, Hi-Fi TTS dataset by NVIDIA' },
  { id: 'fa_IR-amir-medium', name: 'Amir', lang: 'fa', accent: '', size: 63221984, license: 'CC0' },
  { id: 'fa_IR-ganji-medium', name: 'Ganji', lang: 'fa', accent: '', size: 63516050, license: 'CC0' },
];

/** Where a voice's model and its settings are downloaded from. */
export function voiceFiles(voice) {
  const [locale, speaker, quality] = voice.id.split('-');
  const path = `${REPOSITORY}${locale.split('_')[0]}/${locale}/${speaker}/${quality}/${voice.id}.onnx`;
  return { model: path, config: `${path}.json` };
}

const baseLanguage = lang => (lang ?? '').toLowerCase().split(/[-_]/)[0];

export const naturalVoicesFor = lang => NATURAL_VOICES.filter(voice => voice.lang === baseLanguage(lang));

export const naturalVoice = id => NATURAL_VOICES.find(voice => voice.id === id);

/** "64 MB" */
export const formatSize = bytes => `${Math.round(bytes / 1e6)} MB`;

/** The browser cache that keeps downloaded voices (see voice-worker.js). */
export const VOICE_CACHE = 'margin-voices';

/** The value a natural voice has in the voice menu and in preferences. */
export const NATURAL_PREFIX = 'piper:';

/**
 * The voice to read a book with, as `{ system }` (a SpeechSynthesisVoice),
 * `{ natural }` (an entry of NATURAL_VOICES), or null when there is none.
 *
 * - `saved` is the reader's choice for this language: a system voice's URI,
 *   or a natural voice's id after NATURAL_PREFIX.
 * - `systemVoices` are the device's voices for the language, most natural
 *   first; `soundsNatural(voice)` tells a good one from a robotic one.
 *   `allVoices` (by default the same) are those the reader could have
 *   chosen, which include other languages' voices when none speaks this one.
 * - `downloaded` holds the ids of natural voices already downloaded.
 *
 * Without a choice, a good system voice wins, then a downloaded natural
 * voice, then any system voice. A natural voice that is not downloaded is
 * never picked for the reader: it has to be chosen, since it is a download.
 */
export function chooseVoice({ lang, saved, systemVoices, allVoices = systemVoices, downloaded, soundsNatural }) {
  if (saved?.startsWith(NATURAL_PREFIX)) {
    const natural = naturalVoice(saved.slice(NATURAL_PREFIX.length));
    if (natural && natural.lang === baseLanguage(lang)) return { natural };
  } else if (saved) {
    const system = allVoices.find(voice => voice.voiceURI === saved);
    if (system) return { system };
  }
  const best = systemVoices[0];
  if (best && soundsNatural(best)) return { system: best };
  const natural = naturalVoicesFor(lang).find(voice => downloaded.has(voice.id));
  if (natural) return { natural };
  return best ? { system: best } : null;
}
