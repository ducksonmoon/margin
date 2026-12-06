/**
 * Persistence for the reading library.
 *
 * IndexedDB holds two object stores:
 *   - `books`: small records with each book's title, reading position,
 *     highlights and saved words.
 *   - `files`: each book's content, keyed by book id. For PDFs this is the
 *     original file as an ArrayBuffer; for EPUBs, `{ pages, resources }`:
 *     pre-rendered HTML pages and their images as Blobs; for text, and EPUBs
 *     imported before images were supported, an array of HTML pages. The
 *     sample book has no entry here, and a starter book has none until it
 *     is first opened.
 *
 * Keeping content apart from the records means saving a reading position
 * never rewrites a large PDF, and startup only loads what the library lists.
 *
 * Small UI preferences live in localStorage.
 */

const DB_NAME = 'margin-library';
const DB_VERSION = 2;

let db;

/** Opens (and if needed creates or upgrades) the library database. */
export async function openDatabase({ onBlocked } = {}) {
  const request = indexedDB.open(DB_NAME, DB_VERSION);
  request.onupgradeneeded = event => upgrade(request.result, request.transaction, event.oldVersion);
  request.onblocked = () => onBlocked?.();
  db = await settle(request);
  // Let a newer version of the app in another tab upgrade the database.
  db.onversionchange = () => db.close();
}

function upgrade(database, transaction, oldVersion) {
  if (oldVersion < 1) {
    database.createObjectStore('books', { keyPath: 'id' });
  }
  if (oldVersion < 2) {
    // Version 1 kept content inside each book record (`data` for PDFs,
    // `pages` for everything else). Move it into the new `files` store.
    const files = database.createObjectStore('files');
    transaction.objectStore('books').openCursor().onsuccess = event => {
      const cursor = event.target.result;
      if (!cursor) return;
      const { data, pages, ...book } = cursor.value;
      const content = data ?? pages;
      if (content) {
        if (book.kind !== 'sample') files.put(content, book.id);
        cursor.update(book);
      }
      cursor.continue();
    };
  }
}

/** Resolves with an IDBRequest's result. */
function settle(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/**
 * Runs `work` with the named object stores in one transaction. Resolves once
 * the transaction commits, with the result of the request `work` returns.
 */
function withStores(storeNames, mode, work) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeNames, mode);
    const stores = [storeNames].flat().map(name => transaction.objectStore(name));
    const request = work(...stores);
    transaction.oncomplete = () => resolve(request?.result);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

export const loadBooks = () =>
  withStores('books', 'readonly', books => books.getAll());

export const saveBook = book =>
  withStores('books', 'readwrite', books => books.put(book));

export const loadContent = id =>
  withStores('files', 'readonly', files => files.get(id));

/** Stores a new book's record and content together. */
export const addBook = (book, content) =>
  withStores(['books', 'files'], 'readwrite', (books, files) => {
    files.put(content, book.id);
    return books.put(book);
  });

/** Deletes a book's record, annotations and content. */
export const deleteBook = id =>
  withStores(['books', 'files'], 'readwrite', (books, files) => {
    files.delete(id);
    return books.delete(id);
  });

/**
 * Stores what a restored backup brings, `[{ book, content }]`, in one
 * transaction: either all of it is saved or none of it is.
 */
export const restoreBooks = changes =>
  withStores(['books', 'files'], 'readwrite', (books, files) => {
    for (const { book, content } of changes) {
      if (content !== undefined) files.put(content, book.id);
      books.put(book);
    }
  });

let persistence;

/**
 * Asks the browser to keep the library when the device runs low on space,
 * instead of clearing it along with other sites' data. Resolves with whether
 * it will. Chrome and Safari decide from how the site is used and Firefox
 * asks the reader, so this is called once there is something worth keeping,
 * and at most once a visit.
 */
export function keepLibrary() {
  persistence ??= (async () => {
    try {
      return (await navigator.storage.persisted()) || (await navigator.storage.persist());
    } catch {
      // No Storage API, or the browser refused: storage stays best-effort.
      return false;
    }
  })();
  return persistence;
}

/** `{ kept, bytes }`: whether the library is safe from clearing, and about how much space the site uses. */
export async function storageStatus() {
  try {
    const [kept, estimate] = await Promise.all([navigator.storage.persisted(), navigator.storage.estimate()]);
    return { kept, bytes: estimate.usage ?? null };
  } catch {
    return { kept: false, bytes: null };
  }
}

/**
 * UI preferences in localStorage, under keys prefixed with `margin-`.
 * Storage can be disabled by the browser; preferences are then not kept.
 */
export const preferences = {
  get(name) {
    try {
      return localStorage.getItem(`margin-${name}`);
    } catch {
      return null;
    }
  },
  set(name, value) {
    try {
      localStorage.setItem(`margin-${name}`, value);
    } catch {
      // Preferences are a convenience; the reader works without them.
    }
  },
};
