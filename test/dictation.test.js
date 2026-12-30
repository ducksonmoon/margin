import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import vm from 'node:vm';
import {
  DICTATION_LANGUAGES, DOWNLOAD_SIZE, ENGINE_COMMIT, ENGINE_FILES, MODEL_FILES, MODEL_REVISION, Transcript,
  dictationLanguage, engineUrl, insertDictation, megabytes, modelUrl, wordsText,
} from '../src/dictation-models.js';

const root = path.resolve(import.meta.dirname, '..');
const dist = path.join(root, 'dist', 'dictate');
const sha256 = data => crypto.createHash('sha256').update(data).digest('hex');
const words = (...list) => list.map(entry => (typeof entry === 'string' ? { text: entry } : entry));

describe('the words TinyASR hears, as text', () => {
  test('words are spaced, except those that join the one before', () => {
    assert.equal(wordsText(words('Hello', 'world')), 'Hello world');
    assert.equal(wordsText(words('It', { text: "'s", join: true }, 'fine', { text: '.', join: true })), "It's fine.");
    assert.equal(wordsText([]), '');
  });

  test('final words build up; the words still open are replaced as they change', () => {
    const transcript = new Transcript();
    transcript.add([{ type: 'partial', open: words('Alice', 'was', 'beat'), tail: [] }]);
    assert.equal(transcript.text, 'Alice was beat');
    transcript.add([{ type: 'partial', open: words('Alice', 'was'), tail: words('beginning') }]);
    assert.equal(transcript.text, 'Alice was beginning');
    transcript.add([{ type: 'commit', words: words('Alice', 'was', 'beginning', { text: '.', join: true }) }, { type: 'eou', at: 1.2, p: 0.9 }]);
    assert.equal(transcript.text, 'Alice was beginning.');
    transcript.add([{ type: 'partial', open: words('To'), tail: words('get') }]);
    assert.equal(transcript.text, 'Alice was beginning. To get');
    transcript.add([{ type: 'commit', words: words('To', 'get', 'tired', { text: '.', join: true }) }]);
    assert.equal(transcript.text, 'Alice was beginning. To get tired.');
  });

  test('a word still open that joins nothing is not glued to the start', () => {
    const transcript = new Transcript().add([{ type: 'partial', open: [{ text: 'well', join: true }] }]);
    assert.equal(transcript.text, 'well');
  });

  test('"replace" swaps every final word (a paragraphing model rewrites them)', () => {
    const transcript = new Transcript().add([{ type: 'commit', words: words('one', 'two') }]);
    transcript.add([{ type: 'replace', words: words('One', 'two.') }]);
    assert.equal(transcript.text, 'One two.');
  });
});

describe('dictated words go into the text', () => {
  test('after what is there, with a space', () => {
    assert.deepEqual(insertDictation('Note:', 5, 5, 'Hello'), { text: 'Note: Hello', caret: 11 });
    assert.deepEqual(insertDictation('Note: ', 6, 6, 'Hello'), { text: 'Note: Hello', caret: 11 });
    assert.deepEqual(insertDictation('', 0, 0, 'Hello'), { text: 'Hello', caret: 5 });
  });

  test('at the caret, spaced from the words on both sides', () => {
    assert.deepEqual(insertDictation('one three', 3, 3, 'two'), { text: 'one two three', caret: 7 });
    assert.deepEqual(insertDictation('one\nthree', 4, 4, 'two'), { text: 'one\ntwo three', caret: 7 });
  });

  test('in place of a selection', () => {
    assert.deepEqual(insertDictation('one TWO three', 4, 7, 'two'), { text: 'one two three', caret: 7 });
  });

  test('nothing heard leaves the text as it was', () => {
    assert.deepEqual(insertDictation('Note:', 5, 5, ''), { text: 'Note:', caret: 5 });
  });

  test('Persian goes in the same way', () => {
    assert.equal(insertDictation('یادداشت:', 8, 8, 'سلام').text, 'یادداشت: سلام');
  });
});

describe('the language dictated in', () => {
  test('is the last one chosen, else Persian for a Persian browser, else English', () => {
    assert.deepEqual(DICTATION_LANGUAGES.map(language => language.code), ['en', 'fa']);
    assert.equal(dictationLanguage('fa', ['en-US']), 'fa');
    assert.equal(dictationLanguage(null, ['fa-IR', 'en']), 'fa');
    assert.equal(dictationLanguage(null, ['en-GB', 'fa']), 'fa');
    assert.equal(dictationLanguage(null, ['en-US']), 'en');
    assert.equal(dictationLanguage('de', ['de-DE']), 'en');
    assert.equal(dictationLanguage(undefined, ['fake']), 'en');
  });
});

describe('the speech engine and model', () => {
  test('the model is downloaded from one Hugging Face revision, with sizes and hashes', () => {
    assert.match(MODEL_REVISION, /^[0-9a-f]{40}$/);
    assert.deepEqual(MODEL_FILES.map(file => file.name), ['en-fa.tzf.gz', 'silero_vad.onnx.gz']);
    for (const file of MODEL_FILES) {
      assert.match(file.sha256, /^[0-9a-f]{64}$/);
      assert.equal(modelUrl(file), `https://huggingface.co/TelegramMessenger/TinyASR/resolve/${MODEL_REVISION}/models/${file.name}`);
    }
    assert.equal(DOWNLOAD_SIZE, 32048492);
    assert.equal(megabytes(DOWNLOAD_SIZE), '32 MB');
  });

  test('the engine comes from one TinyASR commit, and the build ships exactly those files', () => {
    assert.match(ENGINE_COMMIT, /^[0-9a-f]{40}$/);
    assert.equal(engineUrl('tinyasr.wasm'), `https://raw.githubusercontent.com/dkaraush/tinyasr/${ENGINE_COMMIT}/web/tinyasr.wasm`);
    assert.equal(engineUrl('LICENSE'), `https://raw.githubusercontent.com/dkaraush/tinyasr/${ENGINE_COMMIT}/LICENSE`);
    for (const [name, hash] of Object.entries(ENGINE_FILES)) {
      const built = path.join(dist, name === 'LICENSE' ? 'Apache-2.0.txt' : name);
      assert.equal(sha256(fs.readFileSync(built)), hash, name);
    }
    assert.match(fs.readFileSync(path.join(dist, 'Apache-2.0.txt'), 'utf8'), /Apache License\s+Version 2\.0/);
    assert.match(fs.readFileSync(path.join(dist, 'LICENSES.txt'), 'utf8'), new RegExp(ENGINE_COMMIT));
  });
});

/** The microphone worklet, run in a stand-in for the browser's audio thread at `rate`. */
function microphoneAt(rate) {
  const pieces = [];
  let Processor;
  const context = vm.createContext({
    sampleRate: rate,
    Float32Array,
    AudioWorkletProcessor: class { port = { postMessage: piece => pieces.push(piece) }; },
    registerProcessor: (name, processor) => { assert.equal(name, 'margin-microphone'); Processor = processor; },
  });
  vm.runInContext(fs.readFileSync(path.join(root, 'src/microphone-worklet.js'), 'utf8'), context);
  const processor = new Processor();
  /** Plays `seconds` of `signal(t)` on `channels` channels, in the audio thread's blocks of 128. */
  const play = (seconds, signal, channels = 1) => {
    const frames = Math.round(seconds * rate);
    for (let start = 0; start < frames; start += 128) {
      const block = Array.from({ length: channels }, (_, channel) => Float32Array.from({ length: Math.min(128, frames - start) }, (_, i) => signal((start + i) / rate, channel)));
      assert.equal(processor.process([block]), true);
    }
  };
  return { pieces, play, samples: () => pieces.reduce((sum, piece) => sum + piece.length, 0) };
}

/** The amplitude of `frequency` in `samples` at 16 kHz. */
function amplitude(samples, frequency) {
  let re = 0;
  let im = 0;
  samples.forEach((sample, i) => {
    re += sample * Math.cos((2 * Math.PI * frequency * i) / 16000);
    im += sample * Math.sin((2 * Math.PI * frequency * i) / 16000);
  });
  return (2 * Math.hypot(re, im)) / samples.length;
}

describe('the microphone, as TinyASR hears it', () => {
  for (const rate of [48000, 44100, 16000, 8000]) {
    test(`a ${rate / 1000} kHz microphone gives 16 kHz, in pieces of 40 ms`, () => {
      const microphone = microphoneAt(rate);
      microphone.play(2, t => Math.sin(2 * Math.PI * 440 * t));
      assert.ok(Math.abs(microphone.samples() - 32000) <= 640, `${microphone.samples()} samples`);
      assert.ok(microphone.pieces.every(piece => piece.length === 640));
      const all = Float32Array.from(microphone.pieces.flatMap(piece => [...piece]));
      // A voice's 440 Hz comes through whole.
      assert.ok(amplitude(all.subarray(1600), 440) > (rate < 16000 ? 0.8 : 0.95), `440 Hz at ${amplitude(all.subarray(1600), 440)}`);
    });
  }

  test('sounds too high for 16 kHz are mostly kept out rather than folded into speech', () => {
    const microphone = microphoneAt(48000);
    // 14 kHz would fold down to 2 kHz, in the middle of speech.
    microphone.play(1, t => Math.sin(2 * Math.PI * 14000 * t));
    const all = Float32Array.from(microphone.pieces.flatMap(piece => [...piece]));
    assert.ok(amplitude(all, 2000) < 0.25, `2 kHz at ${amplitude(all, 2000)}`);
  });

  test('a stereo microphone is heard as one channel', () => {
    const microphone = microphoneAt(48000);
    microphone.play(0.5, (t, channel) => (channel ? 0.5 : -0.5) + Math.sin(2 * Math.PI * 300 * t) * 0.2, 2);
    const all = Float32Array.from(microphone.pieces.flatMap(piece => [...piece]));
    const mean = all.reduce((sum, sample) => sum + sample, 0) / all.length;
    assert.ok(Math.abs(mean) < 0.01 && amplitude(all, 300) > 0.18, `mean ${mean}, 300 Hz at ${amplitude(all, 300)}`);
  });
});
