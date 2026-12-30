/**
 * Dictation: what Margin's speech recognition is made of, and how its words
 * become text. Kept apart from the panel and the worker so it can be tested
 * without a browser.
 *
 * The recognizer is TinyASR, Telegram's on-device speech recognition
 * (Apache 2.0), run as WebAssembly: everything said stays on the device.
 * Its engine is built by the TinyASR project; build.cjs downloads the files
 * named here from one commit and checks their hashes. The model, which
 * hears English and Persian, is downloaded by the reader's browser the first
 * time they dictate, from TinyASR's repository on Hugging Face, pinned to
 * one revision, and kept for next time.
 */

/** The TinyASR commit the engine is taken from (github.com/dkaraush/tinyasr). */
export const ENGINE_COMMIT = 'c2e03f26442ab2e4b9e14c3919a85eede2f86d84';

/**
 * The engine's files, by name, with their SHA-256: one with WebAssembly's
 * relaxed SIMD, faster where the browser has it, and one without.
 */
export const ENGINE_FILES = {
  'tinyasr-relaxed.wasm': '02f5b68c069a71596817992adfdfeb1657e979b39fdb9463c48ecbef7acf1e1d',
  'tinyasr.wasm': 'feaf674f85b66ff80243397f3c10f103d5eef92ffae277490601ea45af2eb0e7',
  LICENSE: 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30',
};

/** Where build.cjs downloads an engine file from. */
export const engineUrl = file => `https://raw.githubusercontent.com/dkaraush/tinyasr/${ENGINE_COMMIT}/${file === 'LICENSE' ? '' : 'web/'}${file}`;

/** The Hugging Face revision of the models (huggingface.co/TelegramMessenger/TinyASR). */
export const MODEL_REVISION = '0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239';

/**
 * What the browser downloads, gzipped, with sizes in bytes: the recognizer
 * for English and Persian, and Silero's voice activity detector, which tells
 * speech from silence.
 */
export const MODEL_FILES = [
  { name: 'en-fa.tzf.gz', size: 30111631, sha256: '026ec5da9f9eede7619f2c18e1fe2766a389dd6368f998572d2edc7cb9e36411' },
  { name: 'silero_vad.onnx.gz', size: 1936861, sha256: '4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13' },
];

export const modelUrl = file => `https://huggingface.co/TelegramMessenger/TinyASR/resolve/${MODEL_REVISION}/models/${file.name}`;

/** Bytes downloaded the first time. */
export const DOWNLOAD_SIZE = MODEL_FILES.reduce((sum, file) => sum + file.size, 0);

/** The browser cache that keeps the downloaded model (see dictation-worker.js). */
export const DICTATION_CACHE = 'margin-dictation';

/** The languages the model hears. A recognition is in one of them. */
export const DICTATION_LANGUAGES = [
  { code: 'en', name: 'English' },
  { code: 'fa', name: 'فارسی' },
];

/** The language to dictate in: the reader's last choice, else Persian for a browser set to it, else English. */
export function dictationLanguage(saved, browserLanguages = []) {
  if (DICTATION_LANGUAGES.some(language => language.code === saved)) return saved;
  return browserLanguages.some(tag => /^fa\b/i.test(tag)) ? 'fa' : 'en';
}

/**
 * TinyASR's words as text: `[{ text, join }]`, where `join` marks a word
 * written without a space before it.
 */
export const wordsText = words => words.map((word, index) => (index && !word.join ? ' ' : '') + word.text).join('');

/**
 * Follows a recognition's events (TinyASR's JSON: "commit" adds final words,
 * "partial" replaces the words not final yet, "replace" swaps every final
 * word) and gives the text heard so far.
 */
export class Transcript {
  final = [];
  open = [];

  /** Applies a batch of events. */
  add(events) {
    for (const event of events) {
      if (event.type === 'commit') {
        this.final.push(...event.words);
        this.open = [];
      } else if (event.type === 'partial') {
        this.open = [...(event.open ?? []), ...(event.tail ?? [])];
      } else if (event.type === 'replace') {
        this.final = [...event.words];
        this.open = [];
      }
    }
    return this;
  }

  /** The final words, then the words still open. */
  get text() {
    return wordsText([...this.final, ...this.open.map((word, index) => (index || this.final.length ? word : { ...word, join: false }))]);
  }
}

/**
 * Places `heard` in `text`, between `start` and `end` (the selection when
 * dictation began, usually the end): with a space before it unless it starts
 * a line, and a space after it unless more is not text. Returns the new text
 * and where the dictated words end, for the caret.
 */
export function insertDictation(text, start, end, heard) {
  const before = text.slice(0, start);
  const after = text.slice(end);
  if (!heard) return { text: before + after, caret: before.length };
  const lead = before && !/\s$/.test(before) ? ' ' : '';
  const trail = after && !/^\s/.test(after) ? ' ' : '';
  const inserted = before + lead + heard;
  return { text: inserted + trail + after, caret: inserted.length };
}

/** "32 MB" */
export const megabytes = bytes => `${Math.round(bytes / 1e6)} MB`;
