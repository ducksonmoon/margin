import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import { JSDOM } from 'jsdom';
import { readableSentences, splitSentences, voicesFor } from '../src/read-aloud-text.js';

before(() => {
  const { window } = new JSDOM('');
  Object.assign(globalThis, { document: window.document, Node: window.Node, NodeFilter: window.NodeFilter });
});

const spoken = (text, lang) => splitSentences(text, lang).map(({ start, end }) => text.slice(start, end));

describe('splitting text into sentences', () => {
  test('sentences are trimmed, and abbreviations and initials do not end them', () => {
    assert.deepEqual(
      spoken('“My dear Mr. Bennet,” said his lady. Dr. J. Watson agreed!  Did he? Yes.'),
      ['“My dear Mr. Bennet,” said his lady.', 'Dr. J. Watson agreed!', 'Did he?', 'Yes.'],
    );
  });

  test('text without letters or digits is not read', () => {
    assert.deepEqual(spoken('* * *'), []);
    assert.deepEqual(spoken(' — '), []);
  });

  test('a long sentence is spoken in parts, cut after a comma where possible', () => {
    const text = `${'word '.repeat(30)}and then, ${'more '.repeat(30)}end.`;
    const parts = spoken(text);
    assert.ok(parts.length > 1);
    assert.ok(parts.every(part => part.length <= 200));
    assert.ok(parts[0].endsWith('then,'));
    assert.equal(parts.join(' ').replace(/\s+/g, ' '), text.replace(/\s+/g, ' '));
  });

  test('Persian text', () => {
    assert.deepEqual(spoken('کتاب خوب است. خواندن آن آسان است؟ بله.', 'fa'), ['کتاب خوب است.', 'خواندن آن آسان است؟', 'بله.']);
  });

  test('Persian initials and abbreviations do not end a sentence, but a number does', () => {
    assert.deepEqual(spoken('ج. ک. رولینگ نویسنده است. او شاد است.', 'fa'), ['ج. ک. رولینگ نویسنده است.', 'او شاد است.']);
    assert.deepEqual(spoken('در سال ۱۳۰۰ ه.ش. شهر کوچک بود. اکنون بزرگ است.', 'fa'), ['در سال ۱۳۰۰ ه.ش. شهر کوچک بود.', 'اکنون بزرگ است.']);
    assert.deepEqual(spoken('صفحهٔ ۵. سپس صفحهٔ ۶.', 'fa'), ['صفحهٔ ۵.', 'سپس صفحهٔ ۶.']);
  });

  test('a long Persian sentence is cut after a Persian comma or semicolon', () => {
    const text = `${'کلمه '.repeat(25)}و سپس، ${'دیگر '.repeat(25)}و آنگاه؛ ${'پایان '.repeat(10)}است.`;
    const parts = spoken(text, 'fa');
    assert.ok(parts.length > 1);
    assert.ok(parts.every(part => part.length <= 200));
    assert.ok(parts[0].endsWith('سپس،'), parts[0]);
    assert.equal(parts.join(' ').replace(/\s+/g, ' '), text.replace(/\s+/g, ' '));
  });
});

describe('sentences on a page', () => {
  const page = html => {
    const root = document.createElement('article');
    root.innerHTML = html;
    return root;
  };

  test('blocks are read separately, with offsets that match the page text', () => {
    const root = page('<h1>Chapter I</h1><p>It is a <em>truth</em> universally acknowledged. Mr. Bennet agreed.</p>');
    const sentences = readableSentences(root, 'en');
    assert.deepEqual(sentences.map(sentence => sentence.text), ['Chapter I', 'It is a truth universally acknowledged.', 'Mr. Bennet agreed.']);
    for (const sentence of sentences) {
      assert.equal(root.textContent.slice(sentence.start, sentence.end), sentence.text);
      assert.equal(sentence.range.toString(), sentence.text);
    }
  });

  test('footnote numbers are not read, but the sentence around them still maps to the page', () => {
    const root = page('<p>Every garden begins with patience<a href="#" data-link-page="2"><sup>1</sup></a>, they say.</p>');
    const [sentence] = readableSentences(root, 'en');
    assert.equal(sentence.text, 'Every garden begins with patience, they say.');
    assert.equal(sentence.range.toString(), 'Every garden begins with patience1, they say.');
  });

  test('line breaks separate words, as in PDF text layers', () => {
    const root = page('<div class="textLayer"><span>The first line ends</span><br><span>and the second begins.</span></div>');
    const [sentence] = readableSentences(root.firstChild, 'en');
    assert.equal(sentence.text, 'The first line ends and the second begins.');
  });

  test('a list item and its nested list are separate', () => {
    const root = page('<ul><li>Water daily <ul><li>in the morning</li></ul> and mulch</li></ul>');
    assert.deepEqual(readableSentences(root, 'en').map(sentence => sentence.text), ['Water daily', 'in the morning', 'and mulch']);
  });
});

describe('choosing a voice', () => {
  const voice = (name, lang, extra = {}) => ({ name, lang, voiceURI: name, localService: true, default: false, ...extra });
  const voices = [
    voice('Zarvox', 'en-US'),
    voice('Samantha', 'en-US', { default: true }),
    voice('Google US English', 'en-US', { localService: false }),
    voice('Microsoft Aria Online (Natural) - English (United States)', 'en-US', { localService: false }),
    voice('Ava (Premium)', 'en_US'),
    voice('Dariush', 'fa-IR'),
  ];

  test('natural voices for the language come first', () => {
    assert.deepEqual(voicesFor('en', voices).map(item => item.name), [
      'Microsoft Aria Online (Natural) - English (United States)',
      'Ava (Premium)',
      'Google US English',
      'Samantha',
      'Zarvox',
    ]);
  });

  test('only voices for the language are offered', () => {
    assert.deepEqual(voicesFor('fa-IR', voices).map(item => item.name), ['Dariush']);
    assert.deepEqual(voicesFor('de', voices), []);
  });
});
