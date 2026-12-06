import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { JSDOM } from 'jsdom';
import {
  BACKUP_VERSION, backupFilename, BackupError, cleanPage, createBackup, formatBytes, lastBackupText, planRestore, readBackup,
} from '../src/backup.js';
import { textToPages } from '../src/import/text.js';

before(() => {
  // Restored pages are checked with DOMParser, which jsdom supplies here.
  const { window } = new JSDOM('');
  globalThis.DOMParser = window.DOMParser;
  globalThis.document = window.document;
});

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const PDF = new TextEncoder().encode('%PDF-1.7\n% a tiny stand-in for a PDF\n%%EOF\n');

const note = (id, page, start, end, extra = {}) => ({ id, bookId: 'x', page, start, end, text: `passage ${id}`, note: '', ...extra });
const word = (id, text, extra = {}) => ({ id, text, meaning: `meaning of ${text}`, target: 'fa', page: 1, ...extra });

function record(id, kind, extra = {}) {
  return { id, title: `Book ${id}`, kind, page: 1, total: 3, notes: [], words: [], addedAt: 1700000000000, ...extra };
}

const EPUB_PAGES = [
  '<h1 data-anchor="start">A Small Garden</h1><p>The <a href="#" data-link-page="2" data-link-anchor="n1">first</a> bed.</p><p><img data-resource="OEBPS/img/rose.png" alt="A rose" class="standalone"></p>',
  '<p lang="fa" dir="rtl">باغ کوچک</p><div class="table-scroll"><table><tbody><tr><td colspan="2">Soil</td></tr></tbody></table></div><p><a href="https://example.org/" target="_blank" rel="noopener noreferrer">More</a><span data-anchor="n1"></span></p>',
  '<pre>\nfirst line\n  indented</pre>',
];

/** A library with one book of every kind Margin stores. */
function library() {
  const books = [
    record('sample', 'sample', { notes: [note('s1', 1, 0, 10)] }),
    record('starter-alice', 'epub', { title: "Alice's Adventures in Wonderland", cover: 'books/alice-in-wonderland.jpg', total: 15 }),
    record('pdf-1', 'pdf', { title: 'Café Notes: Volume 2', page: 2, scroll: { 2: 300 }, zoom: 1.2, notes: [note('p1', 2, 5, 15, { note: 'A thought' })] }),
    record('txt-1', 'txt', { title: 'نامه‌ها', language: 'fa', words: [word('w1', 'patience')] }),
    record('epub-1', 'epub', { author: 'Ada Field', direction: 'ltr', cover: 'data:image/jpeg;base64,/9j/4AAQ', total: 3 }),
    record('legacy-1', 'epub', { title: 'An older import' }),
  ];
  const contents = {
    'starter-alice': { pages: ['<p>Alice</p>'], resources: {} },
    'pdf-1': PDF.slice().buffer,
    'txt-1': textToPages('First paragraph.\n\nSecond paragraph,\nwith a line break & an ampersand.'),
    'epub-1': { pages: EPUB_PAGES, resources: { 'OEBPS/img/rose.png': new Blob([PNG], { type: 'image/png' }) } },
    'legacy-1': ['<p>Pages without images.</p>'],
  };
  return { books, load: async id => contents[id] };
}

const bytesOf = async blob => new Uint8Array(await blob.arrayBuffer());

async function backupOf(books, load) {
  return bytesOf(await createBackup(books, load, { date: new Date(2026, 11, 6, 9, 30) }));
}

/** A backup zip written by hand, to try files Margin would never write. */
function handmadeBackup(books, files = {}, manifest = {}) {
  return zipSync({
    'margin-library.json': strToU8(JSON.stringify({ format: 'margin-library', version: 1, books, ...manifest })),
    ...files,
  });
}

describe('backupFilename', () => {
  test('names the file after the local date', () => {
    assert.equal(backupFilename(new Date(2026, 0, 5, 23, 59)), 'margin-library-2026-01-05.zip');
  });
});

describe('createBackup and readBackup', () => {
  test('a library comes back as it was: records, PDFs, pages and images', async () => {
    const { books, load } = library();
    const restored = readBackup(await backupOf(books, load));

    assert.deepEqual(restored.map(item => item.book.id), books.map(book => book.id));
    for (const { book } of restored) {
      const original = books.find(item => item.id === book.id);
      const expected = { ...original, notes: original.notes.map(item => ({ ...item, bookId: original.id })) };
      assert.deepEqual(book, expected);
    }

    const content = Object.fromEntries(restored.map(item => [item.book.id, item.content]));
    assert.ok(content['pdf-1'] instanceof ArrayBuffer);
    assert.deepEqual(new Uint8Array(content['pdf-1']), PDF);
    assert.deepEqual(content['txt-1'], await load('txt-1'));
    assert.deepEqual(content['legacy-1'], ['<p>Pages without images.</p>']);
    assert.deepEqual(content['epub-1'].pages, EPUB_PAGES, 'Margin’s own pages pass the check unchanged');
    const rose = content['epub-1'].resources['OEBPS/img/rose.png'];
    assert.equal(rose.type, 'image/png');
    assert.deepEqual(await bytesOf(rose), PNG);
  });

  test('books that come with Margin are kept as records only', async () => {
    const { books, load } = library();
    const restored = readBackup(await backupOf(books, load));
    assert.equal(restored.find(item => item.book.id === 'sample').content, undefined);
    assert.equal(restored.find(item => item.book.id === 'starter-alice').content, undefined);
  });

  test('the zip is easy to look through: a manifest, PDFs as files, pages and images per book', async () => {
    const { books, load } = library();
    const files = unzipSync(await backupOf(books, load));
    assert.deepEqual(Object.keys(files).sort(), [
      'books/3-cafe-notes-volume-2.pdf',
      'books/4/pages.json',
      'books/5-book-epub-1/images/1.png',
      'books/5-book-epub-1/pages.json',
      'books/6-an-older-import/pages.json',
      'margin-library.json',
    ]);
    assert.deepEqual(files['books/3-cafe-notes-volume-2.pdf'], PDF);
    const manifest = JSON.parse(strFromU8(files['margin-library.json']));
    assert.equal(manifest.format, 'margin-library');
    assert.equal(manifest.version, BACKUP_VERSION);
    assert.equal(manifest.exportedAt, new Date(2026, 11, 6, 9, 30).toISOString());
  });

  test('a book with nothing stored is left out, since it could not be opened', async () => {
    const { books } = library();
    const restored = readBackup(await backupOf(books, async () => undefined));
    assert.deepEqual(restored.map(item => item.book.id), ['sample', 'starter-alice']);
  });

  test('content is loaded one book at a time', async () => {
    const { books, load } = library();
    let loading = 0;
    let most = 0;
    await backupOf(books, async id => {
      most = Math.max(most, ++loading);
      await new Promise(resolve => setTimeout(resolve, 1));
      loading -= 1;
      return load(id);
    });
    assert.equal(most, 1);
  });
});

describe('readBackup refuses files it cannot restore', () => {
  const refuses = (bytes, message) => assert.throws(() => readBackup(bytes), error => error instanceof BackupError && message.test(error.message));

  test('files that are not backups', () => {
    refuses(new TextEncoder().encode('just some text'), /not a Margin library backup/);
    refuses(zipSync({ 'notes.txt': strToU8('hello') }), /not a Margin library backup/);
    refuses(zipSync({ 'margin-library.json': strToU8('{ broken') }), /not a Margin library backup/);
    refuses(handmadeBackup([], {}, { format: 'something-else' }), /not a Margin library backup/);
    refuses(handmadeBackup(undefined), /not a Margin library backup/);
  });

  test('backups from a newer Margin', () => {
    refuses(handmadeBackup([], {}, { version: BACKUP_VERSION + 1 }), /newer version of Margin/);
  });
});

describe('readBackup checks every record', () => {
  const pages = { 'p.json': strToU8(JSON.stringify(['<p>Hi</p>'])) };
  const textBook = (fields, content = { type: 'pages', file: 'p.json' }) => ({ record: { ...record('t', 'txt'), ...fields }, content });
  const restoredBook = (fields, content) => readBackup(handmadeBackup([textBook(fields, content)], pages))[0]?.book;

  test('unusable records are left out', () => {
    assert.equal(restoredBook({ id: '' }), undefined);
    assert.equal(restoredBook({ title: 42 }), undefined);
    assert.equal(restoredBook({ kind: 'exe' }), undefined);
    assert.equal(restoredBook({ kind: 'sample' }), undefined, 'only the sample book is a sample');
    assert.equal(restoredBook({ total: 0 }), undefined);
    assert.equal(restoredBook({}, { type: 'pages', file: 'missing.json' }), undefined);
    assert.equal(restoredBook({}, { type: 'pages', file: '__proto__' }), undefined);
    assert.equal(restoredBook({}, { type: 'pdf', file: 'p.json' }), undefined, 'content must match the kind of book');
  });

  test('a repeated book is restored once', () => {
    const restored = readBackup(handmadeBackup([textBook({}), textBook({ title: 'Again' })], pages));
    assert.deepEqual(restored.map(item => item.book.title), ['Book t']);
  });

  test('only the fields Margin uses are kept, each of the right type', () => {
    const book = restoredBook({
      page: 99,
      language: 'en" onload="x',
      direction: 'sideways',
      cover: 'https://tracker.example/pixel.png',
      zoom: 9,
      scroll: { 1: 120, 2: -5, x: 3, 4: 'far' },
      secret: 'not kept',
      notes: [
        note('a', 1, 0, 4),
        note('a', 2, 0, 4),
        note('b', 1, 0, 4),
        note('c', 1, 5, 2),
        { id: 'd', page: 1, start: 0 },
        'not a note',
      ],
      words: [word('w', 'hello'), word('v', 'hello'), word('u', 'bye', { target: 42 }), { id: 'z', text: 'x' }],
    });
    assert.equal(book.page, 3, 'the page is within the book');
    assert.equal(book.language, undefined);
    assert.equal(book.direction, undefined);
    assert.equal(book.cover, undefined, 'a cover never reaches the network');
    assert.equal(book.zoom, 2);
    assert.deepEqual(book.scroll, { 1: 120 });
    assert.equal(book.secret, undefined);
    assert.deepEqual(book.notes, [{ ...note('a', 1, 0, 4), bookId: 't' }], 'repeats and broken highlights are dropped');
    assert.deepEqual(book.words.map(item => item.id), ['w', 'u']);
    assert.equal(book.words[1].target, undefined);
  });

  test('a starter book keeps its cover from Margin', () => {
    const starter = { record: record('starter-pride', 'epub', { cover: 'books/pride-and-prejudice.jpg' }) };
    assert.equal(readBackup(handmadeBackup([starter]))[0].book.cover, 'books/pride-and-prejudice.jpg');
  });

  test('only images are restored as an EPUB’s resources', () => {
    const files = {
      'p.json': strToU8(JSON.stringify(['<p><img data-resource="a.png" alt=""></p>'])),
      'a.png': PNG,
      'b.html': strToU8('<script>alert(1)</script>'),
    };
    const content = {
      type: 'epub',
      file: 'p.json',
      resources: [
        { path: 'a.png', type: 'image/png', file: 'a.png' },
        { path: 'b.html', type: 'text/html', file: 'b.html' },
        { path: '__proto__', type: 'image/png', file: 'a.png' },
      ],
    };
    const [{ content: restored }] = readBackup(handmadeBackup([{ record: record('e', 'epub'), content }], files));
    assert.deepEqual(Object.keys(restored.resources).sort(), ['__proto__', 'a.png']);
    assert.equal(Object.getPrototypeOf(restored.resources), Object.prototype);
  });
});

describe('cleanPage', () => {
  test('pages Margin wrote come back character for character', () => {
    const pages = [...EPUB_PAGES, ...textToPages('# Title\n\nSome **bold** and `code`.\n\n> quoted\n\n---\n\n```\nfenced <code>\n```')];
    for (const page of pages) assert.equal(cleanPage(page), page);
  });

  test('scripts, handlers, styles, embeds and odd links are taken out', () => {
    const cleaned = cleanPage([
      '<p onclick="steal()" style="color:red" class="intro">Kept <script>steal()</script>text</p>',
      '<img src="https://tracker.example/p.png" data-resource="a.png" onerror="steal()" alt="x">',
      '<iframe src="https://example.org"></iframe><svg><image href="x.png"/></svg>',
      '<a href="javascript:steal()">bad</a> <a href="https://example.org/" target="_top">good</a>',
      '<form><input value="x"></form><style>p{}</style><template><p>hidden</p></template>',
    ].join(''));
    assert.equal(cleaned, '<p class="intro">Kept text</p><img data-resource="a.png" alt="x"><a>bad</a> <a href="https://example.org/">good</a>');
  });
});

describe('planRestore', () => {
  const current = () => [
    record('sample', 'sample', { page: 2, notes: [note('s1', 1, 0, 10)] }),
    record('mine', 'pdf', { page: 3, total: 10, zoom: 1.1, scroll: { 3: 50 }, notes: [note('m1', 1, 0, 5)], words: [word('mw', 'hello')] }),
  ];

  test('a book the library lacks is added with its content', () => {
    const added = { book: record('new', 'txt', { notes: [note('n1', 1, 0, 3)], words: [word('nw', 'bye')] }), content: ['<p>Hi</p>'] };
    const plan = planRestore(current(), [added]);
    assert.deepEqual(plan.changes, [added]);
    assert.deepEqual({ books: plan.books, notes: plan.notes, words: plan.words }, { books: 1, notes: 1, words: 1 });
  });

  test('a book the library has gains what it lacks, and nothing is lost', () => {
    const library = current();
    const before = structuredClone(library);
    const backup = [{
      book: record('mine', 'pdf', {
        page: 7,
        total: 10,
        zoom: 1.5,
        scroll: { 3: 999, 7: 120 },
        notes: [note('m1', 1, 0, 5, { note: 'changed' }), note('other-id-same-passage', 1, 0, 5), note('m2', 4, 2, 9)],
        words: [word('mw', 'hello'), word('other-id', 'hello'), word('mw2', 'world')],
      }),
      content: undefined,
    }];
    const plan = planRestore(library, backup);
    assert.deepEqual(library, before, 'the library’s records are left as they are');
    assert.equal(plan.changes.length, 1);
    const [{ book, content }] = plan.changes;
    assert.equal(content, undefined, 'a book’s stored content is never replaced');
    assert.deepEqual(book.notes.map(item => item.id), ['m1', 'm2']);
    assert.equal(book.notes[0].note, '', 'the library’s own thoughts win');
    assert.deepEqual(book.words.map(item => item.id), ['mw', 'mw2']);
    assert.equal(book.page, 7, 'the place further on wins');
    assert.equal(book.zoom, 1.1, 'the library’s own text size wins');
    assert.deepEqual(book.scroll, { 3: 50, 7: 120 });
    assert.deepEqual({ books: plan.books, notes: plan.notes, words: plan.words }, { books: 0, notes: 1, words: 1 });
  });

  test('an earlier place, or one past the end, does not move the reader', () => {
    const earlier = planRestore(current(), [{ book: record('mine', 'pdf', { page: 1, total: 10, notes: [note('m3', 2, 0, 1)] }) }]);
    assert.equal(earlier.changes[0].book.page, 3);
    const pastTheEnd = planRestore(current(), [{ book: record('mine', 'pdf', { page: 50, total: 60 }) }]);
    assert.deepEqual(pastTheEnd.changes, []);
  });

  test('the sample book gains highlights like any other', () => {
    const plan = planRestore(current(), [{ book: record('sample', 'sample', { notes: [note('s2', 3, 0, 4)] }) }]);
    assert.deepEqual(plan.changes[0].book.notes.map(item => item.id), ['s1', 's2']);
    assert.equal(plan.changes[0].book.page, 2);
  });

  test('a library that already has everything is left alone', () => {
    const library = current();
    const plan = planRestore(library, library.map(book => ({ book: structuredClone(book) })));
    assert.deepEqual(plan, { changes: [], books: 0, notes: 0, words: 0 });
  });

  test('a fresh library takes the backup’s text size', () => {
    const plan = planRestore([record('sample', 'sample')], [{ book: record('sample', 'sample', { zoom: 1.4 }) }]);
    assert.equal(plan.changes[0].book.zoom, 1.4);
  });
});

describe('storage status text', () => {
  test('lastBackupText counts calendar days', () => {
    const now = new Date(2026, 11, 6, 8, 0).getTime();
    assert.equal(lastBackupText(0, now), 'never');
    assert.equal(lastBackupText(new Date(2026, 11, 6, 7, 0).getTime(), now), 'today');
    assert.equal(lastBackupText(new Date(2026, 11, 5, 23, 0).getTime(), now), 'yesterday');
    assert.equal(lastBackupText(new Date(2026, 10, 20, 12, 0).getTime(), now), '16 days ago');
  });

  test('formatBytes', () => {
    assert.equal(formatBytes(300), '1 KB');
    assert.equal(formatBytes(48_200), '48 KB');
    assert.equal(formatBytes(3_456_000), '3.5 MB');
    assert.equal(formatBytes(34_000_000), '34 MB');
    assert.equal(formatBytes(2_340_000_000), '2.3 GB');
  });
});
