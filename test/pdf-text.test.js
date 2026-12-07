import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { inReadingOrder } from '../src/pdf-text.js';

// Items shaped as PDF.js gives them. The positions of the Persian lines are
// those of a real law text exported by pdfFactory, which draws every
// right-to-left line from left to right in pieces, in joined letter shapes.
const SIZE = 11.3;
const item = (str, x, width, { y = 612.2, eol = false } = {}) => ({
  str,
  dir: /[؀-ۿﭐ-ﻼ]/.test(str) ? 'rtl' : 'ltr',
  width,
  height: str.trim() ? SIZE : 0,
  transform: [SIZE, 0, 0, SIZE, x, y],
  fontName: 'g_d0_f1',
  hasEOL: eol,
});
/** PDF.js's empty item that ends the line before it, drawn where the next line starts. */
const lineEnd = (x, y) => item('', x, 0, { y, eol: true });
/** A line's items, from [text, x, width]. */
const line = (y, ...parts) => parts.map(([str, x, width]) => item(str, x, width, { y }));

/** The text layer's text: each item's text, and a line break wherever an item ends a line. */
const read = items => items.map(each => (each.str ?? '') + (each.hasEOL ? '\n' : '')).join('');
const lines = items => read(items).split('\n').filter(Boolean);

describe('PDF text in reading order', () => {
  test('a Persian line drawn in pieces, each from left to right, reads from right to left', () => {
    const items = [
      lineEnd(488.6, 612.2),
      ...line(612.2,
        ['ماده', 488.6, 13.3], ['1', 481.7, 4.7], ['-', 476.6, 4.7],
        ['و', 279.1, 4.4], [' ', 283.5, 2.1], ['اجتماعی', 285.6, 28.8], [' ', 314.4, 2.4], ['هاي', 316.8, 14.0], [' ', 330.8, 2.1],
        ['بیمه', 332.9, 12.7], [' ', 345.6, 2.2], ['انواع', 347.8, 15.6], [' ', 363.3, 2.2], ['گسترش', 365.5, 27.7], [' ', 393.2, 2.3],
        ['و', 395.5, 4.4], [' ', 399.9, 2.1], ['تعمیم', 402.0, 18.7], [' ', 420.7, 2.5], ['و', 423.1, 4.4], [' ', 427.5, 2.1],
        ['اجرا', 429.6, 14.4], [' ', 444.0, 2.7], ['منظور', 446.6, 19.8], [' ', 466.4, 2.3], ['به', 468.7, 5.7],
        ['تـامین', 111.6, 19.9], [' ', 131.5, 2.5], ['اي', 133.9, 9.1], [' ', 143.0, 2.4], ['برنامه', 145.4, 17.7], [' ', 163.2, 2.2],
        ['با', 165.4, 4.3], [' ', 169.6, 2.2], ['متناسب', 171.8, 24.8], [' ', 196.6, 2.3], ['و', 199.0, 4.4], [' ', 203.3, 2.1],
        ['هماهنگ', 205.4, 29.6], [' ', 235.0, 2.4], ['نظام', 237.4, 13.4], [' ', 250.8, 2.2], ['استقرار', 253.0, 23.7]),
      lineEnd(196.3, 593.5),
    ];
    assert.deepEqual(lines(inReadingOrder(items)), [
      'ماده 1- به منظور اجرا و تعمیم و گسترش انواع بیمه هاي اجتماعی و استقرار نظام هماهنگ و متناسب با برنامه اي تـامین',
    ]);
  });

  test('a space goes between words that stand apart with none between them', () => {
    const items = [
      lineEnd(309.1, 710.9),
      ...line(710.9, ['بسمه', 309.1, 17.5], ['تعالی', 286.6, 20.4]),
      lineEnd(258.5, 689.0),
      ...line(689.0, ['اجتماعی', 258.5, 40.8], [' ', 299.3, 2.7], ['تامین', 301.9, 24.6], [' ', 326.5, 2.8], ['قانون', 329.3, 25.6]),
    ];
    const ordered = inReadingOrder(items);
    assert.deepEqual(lines(ordered), ['بسمه تعالی', 'قانون تامین اجتماعی']);
    const space = ordered.find(each => each.str === ' ' && each.transform[5] === 710.9);
    assert.equal(space.transform[4], 307.0, 'the space stands in the gap');
    assert.ok(Math.abs(space.width - 2.1) < 1e-9);
  });

  test('joined letter shapes become plain letters, and brackets drawn mirrored read the right way round', () => {
    const items = line(199.0,
      ['10', 493.0, 9.0], ['-', 487.9, 4.7],
      ['پﺰﺷکی', 412.1, 24.8], [' ', 436.9, 2.6], ['کﻤکی', 439.4, 22.8], [' ', 462.2, 2.4], ['وﺳﺎﯾﻞ', 464.6, 21.1],
      [')', 406.6, 3.2], ['پﺮوﺗﺰواﺗﺰ', 375.1, 31.3], ['(', 372.0, 3.2], ['وﺳﺎﯾﻞ', 348.7, 21.2]);
    assert.equal(read(inReadingOrder(items)), '10- وسایل کمکی پزشکی (پروتزواتز) وسایل');
  });

  test('numbers keep their digits in order, with the punctuation and percent signs around them', () => {
    const year = line(186.0,
      ['ﺳﺎل', 241.9, 13.3], ['1354', 221.8, 18.1], ['،', 218.9, 2.8], ['19', 207.6, 9.0], ['%', 203.0, 4.7], ['ﺣﻘﻮق', 180.0, 20.7]);
    assert.equal(read(inReadingOrder(year)), 'سال 1354، 19% حقوق');

    const fraction = line(693.4,
      ['بیش', 460.6, 14.8], ['از', 452.2, 6.0], [')', 446.9, 3.2], ['3', 442.3, 4.7], [')/(', 433.2, 9.2], ['1', 428.6, 4.7], ['(', 425.5, 3.2], ['از', 417.1, 6.0]);
    assert.equal(read(inReadingOrder(fraction)), 'بیش از (1)/(3) از');

    const date = line(500, ['1354', 160, 18], ['/', 178, 3], ['4', 181, 4.7], ['/', 185.7, 3], ['3', 188.7, 4.7], ['تاریخ', 195.7, 20]);
    assert.equal(read(inReadingOrder(date)), 'تاریخ 1354/4/3');

    // A percent sign drawn on the number's right side.
    const percent = line(500, ['حقوق', 100, 20], ['25', 123, 9], ['%', 132, 4.7], ['با', 139, 5]);
    assert.equal(read(inReadingOrder(percent)), 'با 25% حقوق');
  });

  test('English words in a Persian line keep their own order, even where they outnumber the Persian', () => {
    const items = [
      ...line(520, ['اجتماعی', 258.5, 40.8], [' ', 299.3, 2.7], ['تامین', 301.9, 24.6], [' ', 326.5, 2.8], ['قانون', 329.3, 25.6]),
      lineEnd(100, 500),
      ...line(500, ['را', 100, 8], ['Windows', 110.3, 30], [' ', 140.3, 2.5], ['10', 142.8, 9], [' ', 151.8, 2.5], ['Pro', 154.3, 14], ['نسخه', 170.6, 18]),
    ];
    assert.deepEqual(lines(inReadingOrder(items)), ['قانون تامین اجتماعی', 'نسخه Windows 10 Pro را']);
    // On an English page the same line is taken as English, whose order the PDF keeps.
    const english = [...line(520, ['A', 50, 10], [' ', 60, 3], ['longer', 63, 40], [' ', 103, 3], ['English', 106, 50], [' ', 156, 3], ['line', 159, 30]), lineEnd(100, 500), ...items.slice(-7)];
    assert.equal(lines(inReadingOrder(english))[1], 'راWindows 10 Proنسخه');
  });

  test('an English line on a Persian page is left as it is', () => {
    const items = [
      ...line(520, ['اجتماعی', 258.5, 40.8], [' ', 299.3, 2.7], ['تامین', 301.9, 24.6], [' ', 326.5, 2.8], ['قانون', 329.3, 25.6]),
      lineEnd(100, 500),
      ...line(500, ['Social', 100, 30], [' ', 130, 3], ['Security', 133, 40], [' ', 173, 3], ['Act', 176, 18]),
    ];
    const ordered = inReadingOrder(items);
    items.slice(-5).forEach((each, index) => assert.equal(ordered.at(-5 + index), each));
  });

  test('a vowel mark or hamza drawn on its own joins the letter before it', () => {
    // Chrome's printing draws «این صفحهٔ 1» letter by letter, the hamza as " ٔ".
    const items = [
      ...line(527.7, ['1', 348.5, 6.7]),
      item(' \u0654', 358.8, 0, { y: 525.4 }),
      ...line(527.7, [' ', 355.2, 4.5], ['ه', 358.6, 7.2], ['ح', 365.8, 8.7], ['ف', 374.5, 6.8], ['ص', 381.4, 11.5], [' ', 392.8, 4.5], ['این', 397.3, 15]),
    ];
    assert.equal(read(inReadingOrder(items)), 'این صفحه\u0654 1');
  });

  test('the end of a line stays at the end, after its pieces are turned round', () => {
    const items = [item('تعالی', 286.6, 20.4), item('بسمه', 309.1, 17.5, { eol: true }), item('بعدی', 300, 18, { y: 590 })];
    const ordered = inReadingOrder(items);
    assert.deepEqual(ordered.map(each => [each.str, each.hasEOL]), [['بسمه', false], [' ', false], ['تعالی', true], ['بعدی', false]]);
  });

  test('a line that already reads right is left exactly as it was, so highlights stay where they are', () => {
    const english = [lineEnd(50, 700), ...line(700, ['Chapter', 50, 40], [' ', 90, 3], ['1', 93, 6]), item('This is page 1.', 50, 80, { y: 680, eol: true })];
    const persian = line(689.0, ['قانون', 329.3, 25.6], [' ', 326.5, 2.8], ['تامین', 301.9, 24.6], [' ', 299.3, 2.7], ['اجتماعی', 258.5, 40.8]);
    for (const items of [english, persian]) {
      const ordered = inReadingOrder(items);
      assert.equal(ordered.length, items.length);
      ordered.forEach((each, index) => assert.equal(each, items[index], `item ${index} is the same object`));
    }
  });

  test('marked content and empty pages pass through', () => {
    const marked = [{ type: 'beginMarkedContent', tag: 'P' }, ...line(500, ['بسمه', 309.1, 17.5], ['تعالی', 286.6, 20.4]), { type: 'endMarkedContent' }];
    const ordered = inReadingOrder(marked);
    assert.equal(ordered[0], marked[0]);
    assert.equal(ordered.at(-1), marked.at(-1));
    assert.equal(read(ordered), 'بسمه تعالی');
    assert.deepEqual(inReadingOrder([]), []);
  });

  test('a line the PDF turns or draws at different heights keeps its order, and only gets plain letters', () => {
    const turned = [{ ...item('ﺑﺴﻤﻪ', 100, 17.5), transform: [0, SIZE, -SIZE, 0, 100, 500] }, { ...item('ﺗﻌﺎﻟﯽ', 100, 20.4), transform: [0, SIZE, -SIZE, 0, 100, 520] }];
    assert.equal(read(inReadingOrder(turned)), 'بسمهتعالی');
  });
});
