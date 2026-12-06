import assert from 'node:assert/strict';
import fs from 'node:fs';
import { before, beforeEach, describe, test } from 'node:test';
import { JSDOM } from 'jsdom';
import { cleanPage } from '../src/backup.js';
import { parseEpub } from '../src/import/epub.js';
import { createStarterBook, missingStarterBooks, rememberRemoved, STARTER_BOOKS } from '../src/starter-books.js';

const shipped = file => new URL(`../src/${file}`, import.meta.url);

before(() => {
  const { window } = new JSDOM('');
  globalThis.DOMParser = window.DOMParser;
  globalThis.document = window.document;
});

describe('starter books', () => {
  for (const starter of STARTER_BOOKS) {
    test(`${starter.title}: the shipped EPUB matches its listing`, () => {
      assert.ok(fs.statSync(shipped(starter.cover)).size > 0);
      const book = parseEpub(fs.readFileSync(shipped(starter.file)));
      assert.equal(book.title, starter.title);
      assert.equal(book.author, starter.author);
      // The page count shows in the library before the book is first opened.
      assert.equal(book.pages.length, starter.total);
      assert.ok(Object.keys(book.resources).length > 0, 'has images');
      // Real books use most of what the importer writes; a restored backup's
      // page check must let all of it through untouched.
      for (const [index, page] of book.pages.entries()) assert.equal(cleanPage(page), page, `page ${index + 1}`);
    });
  }

  test('records start on page 1 with the shipped cover and no annotations', () => {
    for (const [index, book] of STARTER_BOOKS.map(createStarterBook).entries()) {
      const starter = STARTER_BOOKS[index];
      assert.deepEqual(
        [book.id, book.kind, book.cover, book.page, book.total, book.notes.length, book.words.length],
        [starter.id, 'epub', starter.cover, 1, starter.total, 0, 0],
      );
    }
  });
});

describe('adding starter books to a library', () => {
  beforeEach(() => {
    const items = new Map();
    globalThis.localStorage = {
      getItem: key => items.get(key) ?? null,
      setItem: (key, value) => items.set(key, String(value)),
    };
  });

  test('a new library gets every starter book', () => {
    assert.deepEqual(missingStarterBooks([]).map(book => book.id), STARTER_BOOKS.map(starter => starter.id));
  });

  test('books already in the library are not added twice', () => {
    const [first] = STARTER_BOOKS;
    assert.ok(!missingStarterBooks([{ id: first.id }]).some(book => book.id === first.id));
  });

  test('a starter book the reader removed is not added back', () => {
    const [first, second] = STARTER_BOOKS;
    rememberRemoved({ id: first.id });
    rememberRemoved({ id: 'a-book-the-reader-added' });
    assert.deepEqual(missingStarterBooks([]).map(book => book.id), [second.id]);
  });
});
