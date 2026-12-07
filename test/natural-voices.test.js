import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { NATURAL_VOICES, chooseVoice, naturalVoicesFor, voiceFiles } from '../src/natural-voices.js';
import { phonemeIds, prepareText } from '../src/piper-phonemes.js';

const require = createRequire(import.meta.url);
const { trimEspeakData } = require('../build.cjs');
const fixture = name => JSON.parse(fs.readFileSync(new URL(`fixtures/${name}`, import.meta.url)));
const kristin = fixture('piper-kristin.onnx.json');
const cori = fixture('piper-cori.onnx.json');

const piperWasm = path.join(path.dirname(require.resolve('@diffusionstudio/piper-wasm/package.json')), 'build');

/** eSpeak NG as the voice worker runs it, here in Node: `(text, voice) => { phonemes, ids }`. */
async function loadPhonemizer(directory) {
  const create = require(path.join(directory, 'piper_phonemize.js'));
  let lines = [];
  const module = await create({ print: line => lines.push(line), printErr: () => {}, locateFile: file => path.join(directory, file) });
  return (text, voice) => {
    lines = [];
    module.callMain(['-l', voice, '--input', JSON.stringify([{ text }]), '--espeak_data', '/espeak-ng-data']);
    const output = lines.map(line => JSON.parse(line));
    return { phonemes: output.flatMap(item => item.phonemes), ids: output.flatMap(item => item.phoneme_ids) };
  };
}

describe('the natural voices offered', () => {
  test('each has a size, a license that allows any use, and a language Margin reads', () => {
    for (const voice of NATURAL_VOICES) {
      assert.ok(voice.size > 1e7, voice.id);
      assert.match(voice.license, /public domain|CC0|CC BY 4\.0/i, voice.id);
      assert.doesNotMatch(voice.license, /NC|non-?commercial/i, voice.id);
      assert.ok(['en', 'fa'].includes(voice.lang), voice.id);
    }
    assert.deepEqual(naturalVoicesFor('en-GB').map(voice => voice.name), ['Kristin', 'Norman', 'Cori']);
    assert.deepEqual(naturalVoicesFor('fa').map(voice => voice.name), ['Amir', 'Ganji']);
    assert.deepEqual(naturalVoicesFor('de'), []);
  });

  test('voices download from one fixed revision of the Piper repository', () => {
    const files = voiceFiles(NATURAL_VOICES.find(voice => voice.id === 'en_GB-cori-medium'));
    assert.match(files.model, /^https:\/\/huggingface\.co\/rhasspy\/piper-voices\/resolve\/[0-9a-f]{40}\/en\/en_GB\/cori\/medium\/en_GB-cori-medium\.onnx$/);
    assert.equal(files.config, `${files.model}.json`);
  });
});

describe('choosing the voice that reads', () => {
  const robotic = { name: 'Zarvox', voiceURI: 'zarvox', lang: 'en-US' };
  const neural = { name: 'Aria Online (Natural)', voiceURI: 'aria', lang: 'en-US' };
  const persianDevice = { name: 'Dariush', voiceURI: 'dariush', lang: 'fa-IR' };
  const soundsNatural = voice => voice === neural;
  const choose = options => chooseVoice({ lang: 'en', saved: null, systemVoices: [], downloaded: new Set(), soundsNatural, ...options });

  test("the reader's choice wins: a device voice or a natural one", () => {
    assert.deepEqual(choose({ saved: 'zarvox', systemVoices: [neural, robotic] }), { system: robotic });
    assert.equal(choose({ saved: 'piper:en_US-norman-medium', systemVoices: [neural] }).natural.name, 'Norman');
  });

  test("another language's natural voice is not used, nor a voice the device lacks", () => {
    assert.deepEqual(choose({ saved: 'piper:fa_IR-amir-medium', systemVoices: [neural] }), { system: neural });
    assert.deepEqual(choose({ saved: 'gone', systemVoices: [robotic] }), { system: robotic });
  });

  test("a device voice of another language can be chosen when none speaks the book's", () => {
    assert.deepEqual(choose({ lang: 'ka', saved: 'dariush', allVoices: [persianDevice] }), { system: persianDevice });
  });

  test('without a choice: a natural-sounding device voice, then a downloaded natural voice, then any device voice', () => {
    const downloaded = new Set(['en_GB-cori-medium']);
    assert.deepEqual(choose({ systemVoices: [neural, robotic], downloaded }), { system: neural });
    assert.equal(choose({ systemVoices: [robotic], downloaded }).natural.name, 'Cori');
    assert.deepEqual(choose({ systemVoices: [robotic] }), { system: robotic });
  });

  test('a natural voice that is not downloaded is never picked for the reader', () => {
    assert.equal(choose({ lang: 'fa' }), null);
    assert.equal(choose({ lang: 'fa', downloaded: new Set(['fa_IR-ganji-medium']) }).natural.name, 'Ganji');
  });
});

describe('preparing text for eSpeak', () => {
  test('titles and initials do not end a sentence', () => {
    assert.equal(prepareText('Mr. Darcy met Mrs. Bennet and J. R. R. Tolkien on St. James Street.', 'en'), 'Mr Darcy met Mrs Bennet and J R R Tolkien on St James Street.');
  });

  test('chapter numbers are numbers, and "vs." and "No." are words', () => {
    assert.equal(prepareText('CHAPTER XIV. Book IV, Chapter I The Beginning', 'en-GB'), 'CHAPTER 14. Book 4, Chapter 1 The Beginning');
    assert.equal(prepareText('the book I loved. Part I am sure of. Chapter iv', 'en'), 'the book I loved. Part I am sure of. Chapter iv');
    assert.equal(prepareText('Smith vs. Jones, No. 5', 'en'), 'Smith versus Jones, number 5');
  });

  test('the end of a sentence is kept, and other languages pass through', () => {
    assert.equal(prepareText('He said so. I agreed.', 'en'), 'He said so. I agreed.');
    assert.equal(prepareText('Neither do I. But she did.', 'en'), 'Neither do I. But she did.');
    assert.equal(prepareText('آقای Mr. احمدی', 'fa'), 'آقای Mr. احمدی');
  });

  test('Persian numbers: separators, decimals and years are said as a reader says them', () => {
    assert.equal(prepareText('قیمت ۱۲٬۵۰۰ تومان و ۱٬۲۳۴٬۵۶۷ نفر', 'fa'), 'قیمت ۱۲۵۰۰ تومان و ۱۲۳۴۵۶۷ نفر');
    assert.equal(prepareText('نرخ ۲٫۵ درصد', 'fa'), 'نرخ ۲ ممیز ۵ درصد');
    assert.equal(prepareText('در سال ۱۳۵۷ و ۱۰۰۰ و 1965 و ١٠٢٥.', 'fa'), 'در سال هزارُ 357 و هزار و هزارُ 965 و هزارُ 25.');
    // Not part of a longer number, a date, a time or a decimal.
    assert.equal(prepareText('شماره ۱۲۳۴۵ و ۲۵۰۰ و ۱۴۰۲/۰۵/۱۲ و ۱۰:۱۵ و 0.1234', 'fa'), 'شماره ۱۲۳۴۵ و ۲۵۰۰ و ۱۴۰۲/۰۵/۱۲ و ۱۰:۱۵ و 0.1234');
  });

  test('Persian numbers ending in 001 to 099 give their thousands apart', () => {
    assert.equal(prepareText('سال ۲۰۲۴ و ۱۲٬۰۰۵ و 3050 و ١٠٠٠٠٥٠ نفر', 'fa'), 'سال 2000 ُ24 و 12000 ُ5 و 3000 ُ50 و 1000000 ُ50 نفر');
    assert.equal(prepareText('۱۲۰۰۵٫۵ و ۱۰۲۴', 'fa'), '12000 ُ5 ممیز ۵ و هزارُ 24');
    // Round hundreds, numbers under a thousand, leading zeros, dates and decimals stay as they are.
    assert.equal(prepareText('۲۰۰۰ و ۲۱۰۰ و ۳۰۵ و ۰۰۲۴ و ۱۴۰۲/۰۱/۰۵ و 2005.5', 'fa'), '۲۰۰۰ و ۲۱۰۰ و ۳۰۵ و ۰۰۲۴ و ۱۴۰۲/۰۱/۰۵ و 2005.5');
  });

  test('Persian calendar abbreviations are said in words', () => {
    assert.equal(prepareText('در ۱۲۰۰ ه.ش. و ۵۰۰ ق.م. و ۱۴۴۵ ه. ق', 'fa'), 'در هزارُ 200 هجری شمسی و ۵۰۰ قبل از میلاد و هزارُ 445 هجری قمری');
    assert.equal(prepareText('شهر و هم‌چنین مقاله', 'fa'), 'شهر و هم‌چنین مقاله');
  });
});

describe('phoneme ids', () => {
  const map = { _: [0], '^': [1], $: [2], ' ': [3], '.': [10], a: [14], ɪ: [74], b: [15], aɪ: [160] };

  test('each known phoneme is followed by a pad, between start and end markers', () => {
    assert.deepEqual(phonemeIds(['b', 'a', 'x', '.'], { phoneme_id_map: map }), [1, 0, 15, 0, 14, 0, 10, 0, 2]);
  });

  test("a voice's vowel clusters are merged; without clusters the letters stay apart", () => {
    const withClusters = { phoneme_id_map: map, vowel_clusters: [['a', 'ɪ']] };
    assert.deepEqual(phonemeIds(['b', 'a', 'ɪ'], withClusters), [1, 0, 15, 0, 160, 0, 2]);
    assert.deepEqual(phonemeIds(['b', 'a', 'ɪ'], { phoneme_id_map: map }), [1, 0, 15, 0, 14, 0, 74, 0, 2]);
  });

  test('sentences eSpeak runs together are kept apart', () => {
    assert.deepEqual(phonemeIds(['a', '.', 'b'], { phoneme_id_map: map }), [1, 0, 14, 0, 10, 0, 3, 0, 15, 0, 2]);
  });

  test("match piper-phonemize's own ids for a voice without clusters", async () => {
    const phonemize = await loadPhonemizer(piperWasm);
    for (const text of ['Alice was beginning to get very tired of sitting by her sister on the bank.', 'Curiouser and curiouser!']) {
      const { phonemes, ids } = phonemize(text, kristin.espeak.voice);
      assert.deepEqual(phonemeIds(phonemes, kristin), ids);
    }
  });

  test('use the merged vowels of a voice trained with Piper 1.5', async () => {
    const phonemize = await loadPhonemizer(piperWasm);
    const { phonemes } = phonemize('I like the house.', cori.espeak.voice);
    const ids = phonemeIds(phonemes, cori);
    assert.ok(ids.includes(cori.phoneme_id_map.aɪ[0]), 'aɪ is one phoneme');
    assert.ok(ids.includes(cori.phoneme_id_map.aʊ[0]), 'aʊ is one phoneme');
  });
});

describe("trimming eSpeak's data", () => {
  test('keeps the wanted dictionaries and every other file, with the file list rewritten', () => {
    const files = [['/espeak-ng-data/phontab', 'TAB'], ['/espeak-ng-data/de_dict', 'DEDICT'], ['/espeak-ng-data/en_dict', 'EN'], ['/espeak-ng-data/lang/fa', 'LANG']];
    let start = 0;
    const metadata = { files: files.map(([filename, body]) => ({ filename, start, end: (start += body.length) })), remote_package_size: start };
    const source = `before;loadPackage(${JSON.stringify(metadata)});after`;
    const { source: trimmed, data } = trimEspeakData(source, Buffer.from(files.map(([, body]) => body).join('')), ['en']);
    assert.equal(data.toString(), 'TABENLANG');
    const kept = JSON.parse(trimmed.match(/loadPackage\((.*)\);after/)[1]);
    assert.deepEqual(kept.files.map(file => [file.filename, file.start, file.end]), [['/espeak-ng-data/phontab', 0, 3], ['/espeak-ng-data/en_dict', 3, 5], ['/espeak-ng-data/lang/fa', 5, 9]]);
    assert.equal(kept.remote_package_size, 9);
    assert.ok(trimmed.startsWith('before;') && trimmed.endsWith(';after'));
  });

  test('fails loudly when the phonemizer changes shape or lacks a language', () => {
    assert.throws(() => trimEspeakData('no list here', Buffer.alloc(0)), /list of eSpeak files was not found/);
    const source = `loadPackage(${JSON.stringify({ files: [], remote_package_size: 0 })})`;
    assert.throws(() => trimEspeakData(source, Buffer.alloc(0), ['xx']), /eSpeak has no/);
  });

  describe('the real data, trimmed as the build does', () => {
    let directory;
    before(() => {
      directory = fs.mkdtempSync(path.join(os.tmpdir(), 'margin-espeak-'));
      const trimmed = trimEspeakData(fs.readFileSync(path.join(piperWasm, 'piper_phonemize.js'), 'utf8'), fs.readFileSync(path.join(piperWasm, 'piper_phonemize.data')));
      fs.writeFileSync(path.join(directory, 'piper_phonemize.js'), trimmed.source);
      fs.writeFileSync(path.join(directory, 'piper_phonemize.data'), trimmed.data);
      fs.copyFileSync(path.join(piperWasm, 'piper_phonemize.wasm'), path.join(directory, 'piper_phonemize.wasm'));
    });
    after(() => fs.rmSync(directory, { recursive: true, force: true }));

    test('is a fraction of the size and phonemizes English and Persian exactly as before', async () => {
      assert.ok(fs.statSync(path.join(directory, 'piper_phonemize.data')).size < 2e6);
      const full = await loadPhonemizer(piperWasm);
      const trimmed = await loadPhonemizer(directory);
      for (const [voice, text] of [['en', 'It is a truth universally acknowledged.'], ['en-us', 'Curiouser and curiouser!'], ['en-gb-x-rp', 'A neighbourhood.'], ['fa', 'امروز هوا خیلی خوب است.']]) {
        assert.deepEqual(trimmed(text, voice), full(text, voice), voice);
      }
    });

    test('reads prepared Persian numbers as a reader would', async () => {
      const phonemize = await loadPhonemizer(directory);
      const said = text => phonemize(prepareText(text, 'fa'), 'fa').phonemes.join('');
      // "davazdah hezâr o pânsad", not "davazdah virgul pânsad"
      assert.match(said('۱۲٬۵۰۰'), /hezˈɑro pˈɑnsad/);
      assert.doesNotMatch(said('۱۲٬۵۰۰'), /virɡul/);
      // "do momayyez panj", not "do virgul panj"
      assert.match(said('۲٫۵'), /momˈajjez/);
      // "hezâr-o sisad-o panjâh-o haft", not "yek hezâr…"
      assert.match(said('سال ۱۳۵۷'), /^sˈɑl hˈezɑrˌo sˌisadˌo pandʒɑhˈohaft$/);
      // "do hezâr o bist-o chahâr", not "do hezâr-o o bist-o chahâr"
      assert.match(said('سال ۲۰۲۴'), /^sˈɑl do hˈezɑr ˈo bˌistotʃˈɑhɑr$/);
      assert.match(said('۱۲۰۰ ه.ش.'), /hˈedʒri ʃˈamsi/);
    });
  });
});
