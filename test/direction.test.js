import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import { JSDOM } from 'jsdom';
import { bookDirection, guessLanguage, languageDirection, markBlockDirections, sampleText, textDirection } from '../src/direction.js';
import { textToPages } from '../src/import/text.js';

before(() => {
  const { window } = new JSDOM('');
  Object.assign(globalThis, { document: window.document, NodeFilter: window.NodeFilter });
});

const PERSIAN = 'امروز هوا خیلی خوب است. من در باغ کتاب می‌خوانم.';
const ARABIC = 'ذهب الولد إلى المدرسة في الصباح الباكر.';
const URDU = 'یہ ایک کتاب ہے۔ میں اسے پڑھ رہا ہوں۔';
const HEBREW = 'הספר מונח על השולחן.';
const ENGLISH = 'The garden is a quiet teacher.';

describe('the direction of a language', () => {
  test('Persian, Arabic, Hebrew and Urdu are written right to left, with or without a region', () => {
    for (const tag of ['fa', 'fa-IR', 'ar', 'ar_EG', 'he', 'iw', 'ur', 'ps', 'ckb', 'yi']) {
      assert.equal(languageDirection(tag), 'rtl', tag);
    }
  });

  test('ISO 639-2 codes, as some EPUBs give them', () => {
    for (const tag of ['per', 'fas', 'ara', 'heb', 'urd']) assert.equal(languageDirection(tag), 'rtl', tag);
  });

  test('a script subtag decides', () => {
    assert.equal(languageDirection('az-Arab'), 'rtl');
    assert.equal(languageDirection('az'), 'ltr');
  });

  test('other languages are written left to right, Japanese too', () => {
    for (const tag of ['en', 'en-US', 'de', 'ja', 'zh-Hant']) assert.equal(languageDirection(tag), 'ltr', tag);
  });

  test('no direction without a known language', () => {
    for (const tag of [undefined, null, '', 'und', 'mul', 'xx', 'not a tag!']) assert.equal(languageDirection(tag), null, String(tag));
  });
});

describe('the direction of text', () => {
  test('right-to-left scripts', () => {
    for (const text of [PERSIAN, ARABIC, URDU, HEBREW]) assert.equal(textDirection(text), 'rtl', text);
  });

  test('left-to-right scripts', () => {
    assert.equal(textDirection(ENGLISH), 'ltr');
    assert.equal(textDirection('Привет, мир'), 'ltr');
  });

  test('digits, punctuation and vowel marks have no direction', () => {
    assert.equal(textDirection('١٢٣ ٤٥٦ ؟ ، 2024 — !'), null);
    assert.equal(textDirection('َُِ'), null);
  });

  test('a few words in the other direction do not change it', () => {
    assert.equal(textDirection('Python یک زبان برنامه‌نویسی است؟'), 'rtl');
    assert.equal(textDirection('She said سلام and smiled at the garden.'), 'ltr');
  });

  test('text that is evenly mixed has no clear direction, unless a majority is enough', () => {
    const mixed = 'برای نصب از دستور npm install --save-dev esbuild استفاده کنید.';
    assert.equal(textDirection(mixed), null);
    assert.equal(textDirection(mixed, { margin: 1 }), 'rtl');
  });
});

describe('guessing a language from text', () => {
  test('Persian, Arabic, Urdu and Hebrew', () => {
    assert.equal(guessLanguage(PERSIAN), 'fa');
    assert.equal(guessLanguage(ARABIC), 'ar');
    assert.equal(guessLanguage(URDU), 'ur');
    assert.equal(guessLanguage(HEBREW), 'he');
  });

  test('Persian typed with Arabic kaf and yeh', () => {
    assert.equal(guessLanguage('امروز هوا خيلي خوب است. من در باغ كتاب مي‌خوانم. پدرم چاي گرم مي‌نوشد.'), 'fa');
  });

  test('a left-to-right script does not tell its language', () => {
    assert.equal(guessLanguage(ENGLISH), null);
    assert.equal(guessLanguage(`${ENGLISH} ${ENGLISH} ${PERSIAN}`), null);
  });
});

describe('a book’s language and direction', () => {
  test('a Persian text file, which declares nothing', () => {
    assert.deepEqual(bookDirection({ text: PERSIAN }), { lang: 'fa', dir: 'rtl' });
  });

  test('an English book', () => {
    assert.deepEqual(bookDirection({ language: 'en', text: ENGLISH }), { lang: 'en', dir: 'ltr' });
    assert.deepEqual(bookDirection({ text: ENGLISH }), { lang: null, dir: 'ltr' });
  });

  test('clear text outweighs a language a converter left at English', () => {
    assert.deepEqual(bookDirection({ language: 'en', direction: 'ltr', text: PERSIAN }), { lang: 'fa', dir: 'rtl' });
  });

  test('a Japanese EPUB whose pages turn right to left still has left-to-right lines', () => {
    assert.deepEqual(bookDirection({ language: 'ja', direction: 'rtl', text: '吾輩は猫である。名前はまだ無い。' }), { lang: 'ja', dir: 'ltr' });
  });

  test('declarations decide when the text is mixed or missing', () => {
    const mixed = `${PERSIAN} ${ENGLISH}`;
    assert.equal(bookDirection({ language: 'fa', text: mixed }).dir, 'rtl');
    assert.equal(bookDirection({ language: 'en', text: mixed }).dir, 'ltr');
    assert.deepEqual(bookDirection({ language: 'ar', direction: 'rtl', text: '' }), { lang: 'ar', dir: 'rtl' });
    assert.deepEqual(bookDirection({ language: 'he' }), { lang: 'he', dir: 'rtl' });
  });

  test('an undetermined language is not kept', () => {
    assert.deepEqual(bookDirection({ language: 'und', text: ENGLISH }), { lang: null, dir: 'ltr' });
  });
});

describe('sampling a book’s text', () => {
  test('text of the pages, without markup', () => {
    assert.equal(sampleText(['<h1>باغ</h1><p>A &amp; B</p>']).trim(), 'باغA & B');
  });

  test('pages spread through the book, so an English title page does not decide', () => {
    const pages = ['<p>Copyright, ISBN and other front matter in English.</p>', ...Array(20).fill(`<p>${PERSIAN}</p>`)];
    const sample = sampleText(pages);
    assert.ok(sample.includes('Copyright'));
    assert.equal(textDirection(sample), 'rtl');
  });

  test('an imported Persian text file reads right to left', () => {
    const pages = textToPages(`باغ کوچک\n\n${PERSIAN}`);
    assert.equal(guessLanguage(sampleText(pages)), 'fa');
  });
});

describe('the direction of each block on a page', () => {
  const page = (html, dir = 'rtl') => {
    const root = document.createElement('article');
    root.setAttribute('dir', dir);
    root.innerHTML = html;
    markBlockDirections(root);
    return root;
  };
  const dirs = root => [...root.querySelectorAll('[data-test]')].map(element => element.getAttribute('dir'));

  test('a block in the other direction gets its own; the rest follow the page', () => {
    const root = page(`<h1 data-test>باغ</h1><p data-test>${PERSIAN}</p><p data-test>“${ENGLISH}”</p><pre data-test>npm install</pre><p data-test>2024</p>`);
    assert.deepEqual(dirs(root), [null, null, 'ltr', 'ltr', null]);
  });

  test('a Persian quotation in an English book', () => {
    const root = page(`<p data-test>${ENGLISH}</p><blockquote data-test>${PERSIAN}</blockquote>`, 'ltr');
    assert.deepEqual(dirs(root), [null, 'rtl']);
  });

  test('a Persian sentence that starts with an English word stays right to left', () => {
    assert.deepEqual(dirs(page('<p data-test>Python یک زبان برنامه‌نویسی است؟</p>')), [null]);
  });

  test('each block counts its own text, without the blocks inside it', () => {
    const root = page(`<div data-test><p data-test>${PERSIAN}</p>${ENGLISH}</div>`);
    assert.deepEqual(dirs(root), ['ltr', 'rtl']);
  });

  test('a block that only holds other blocks counts all their text', () => {
    const quote = page(`<blockquote data-test><p data-test>${ENGLISH}</p></blockquote>`);
    assert.deepEqual(dirs(quote), ['ltr', null]);
    const mixed = page(`<blockquote data-test><p data-test>${ENGLISH}</p><p data-test>${PERSIAN}</p></blockquote>`);
    assert.deepEqual(dirs(mixed), [null, 'ltr', null]);
  });

  test('directions the book declares are kept, with what is inside them', () => {
    const root = page(`<div dir="rtl" data-test><p data-test>${ENGLISH}</p></div><p dir="auto" data-test>${PERSIAN}</p>`, 'ltr');
    assert.deepEqual(dirs(root), ['rtl', null, 'auto']);
  });

  test('only attributes change, so offsets into the text stay the same', () => {
    const html = `<p>${PERSIAN}</p><p>${ENGLISH} <em>quietly</em></p>`;
    const root = page(html);
    const unmarked = document.createElement('article');
    unmarked.innerHTML = html;
    assert.equal(root.textContent, unmarked.textContent);
  });
});
