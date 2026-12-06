/**
 * Backing up the whole library to one file, and restoring it.
 *
 * A backup is a zip that holds:
 *   margin-library.json        every book's record (title, place, highlights,
 *                              thoughts and saved words) and where its
 *                              content is in the zip
 *   books/1-title.pdf          a PDF, exactly as it was added
 *   books/2-title/pages.json   the pages of an EPUB or a text book
 *   books/2-title/images/…     the images of an EPUB
 *
 * The sample book and the starter books come with Margin, so only their
 * records are kept: their pages come from Margin again when they are opened.
 *
 * Restoring never removes or replaces anything (see planRestore). A backup
 * is a file anyone could have made, so every record is checked and every
 * page is held to the same allowlist as an imported EPUB before it is stored.
 */

import { strFromU8, strToU8, unzipSync, Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import { KEPT } from './import/epub.js';
import { SAMPLE_BOOK_ID } from './sample-book.js';
import { isStarterBook, STARTER_BOOKS } from './starter-books.js';

export const BACKUP_FORMAT = 'margin-library';
export const BACKUP_VERSION = 1;
const MANIFEST = 'margin-library.json';
/** Larger than any book Margin accepts, so a larger entry is not from a backup. */
const MAX_ENTRY_BYTES = 200 * 1024 * 1024;
const BOOK_KINDS = ['pdf', 'epub', 'txt', 'md'];
const ZOOM = { min: 0.7, max: 2 };

const IMAGE_EXTENSIONS = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/svg+xml': 'svg',
  'image/bmp': 'bmp',
};

const NOT_A_BACKUP = 'This file is not a Margin library backup.';

const DAY_MS = 24 * 60 * 60 * 1000;

/** A file that cannot be restored, with a message for the reader. */
export class BackupError extends Error {}

/** `margin-library-2026-12-06.zip`, in the reader's own time zone. */
export function backupFilename(date = new Date()) {
  const pad = number => String(number).padStart(2, '0');
  return `margin-library-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}.zip`;
}

const comesWithMargin = book => book.id === SAMPLE_BOOK_ID || isStarterBook(book);

/** A short ASCII name for a book's files, so an unzipped backup is easy to look through. */
function folderFor(book, number) {
  const slug = book.title
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '-')
    .slice(0, 40)
    .replace(/-+$/, '');
  return `books/${number}${slug ? `-${slug}` : ''}`;
}

const asBytes = data => {
  if (data instanceof Uint8Array) return data;
  return ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data);
};

/**
 * Zips the library. `loadContent(id)` resolves with a book's stored content;
 * it is called for one book at a time, so the library is never in memory
 * twice over. Resolves with the backup as a Blob.
 */
export async function createBackup(books, loadContent, { date = new Date() } = {}) {
  const parts = [];
  let failure;
  const zip = new Zip((error, chunk) => {
    if (error) failure ??= error;
    else parts.push(chunk);
  });
  const add = (name, bytes, { compress }) => {
    const file = compress ? new ZipDeflate(name, { level: 6 }) : new ZipPassThrough(name);
    zip.add(file);
    file.push(bytes, true);
  };

  const entries = [];
  for (const book of books) {
    const entry = { record: book };
    if (!comesWithMargin(book)) {
      const content = await loadContent(book.id);
      // A book with nothing stored could not be opened after a restore either.
      if (!content) continue;
      entry.content = await addContent(add, book, content, folderFor(book, entries.length + 1));
    }
    entries.push(entry);
  }
  const manifest = { format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: date.toISOString(), books: entries };
  add(MANIFEST, strToU8(JSON.stringify(manifest, null, 1)), { compress: true });
  zip.end();
  if (failure) throw failure;
  return new Blob(parts, { type: 'application/zip' });
}

/** Adds a book's content to the zip and says where it went. PDFs and images are already compressed. */
async function addContent(add, book, content, folder) {
  if (book.kind === 'pdf') {
    const file = `${folder}.pdf`;
    add(file, asBytes(content), { compress: false });
    return { type: 'pdf', file };
  }
  const file = `${folder}/pages.json`;
  const pages = Array.isArray(content) ? content : content.pages;
  add(file, strToU8(JSON.stringify(pages)), { compress: true });
  if (Array.isArray(content)) return { type: 'pages', file };

  const resources = [];
  for (const [path, blob] of Object.entries(content.resources ?? {})) {
    const name = `${folder}/images/${resources.length + 1}.${IMAGE_EXTENSIONS[blob.type] ?? 'bin'}`;
    add(name, new Uint8Array(await blob.arrayBuffer()), { compress: false });
    resources.push({ path, type: blob.type, file: name });
  }
  return { type: 'epub', file, resources };
}

/**
 * Reads a backup made by createBackup, as bytes. Returns `[{ book, content }]`
 * with each checked record and its content ready to store (none for books
 * that come with Margin). Books whose record or content is unusable are left
 * out. Throws a BackupError when the file is not a backup this version of
 * Margin can read.
 */
export function readBackup(bytes) {
  let files;
  try {
    files = unzipSync(asBytes(bytes), { filter: file => file.originalSize <= MAX_ENTRY_BYTES });
  } catch {
    throw new BackupError(NOT_A_BACKUP);
  }
  const manifest = parseJson(entryOf(files, MANIFEST));
  if (manifest?.format !== BACKUP_FORMAT || !Array.isArray(manifest.books)) throw new BackupError(NOT_A_BACKUP);
  if (!(manifest.version <= BACKUP_VERSION)) {
    throw new BackupError('This backup was made by a newer version of Margin. Reload the page to update Margin, then try again.');
  }

  const restored = [];
  for (const entry of manifest.books) {
    const book = cleanBook(entry?.record);
    if (!book || restored.some(item => item.book.id === book.id)) continue;
    let content;
    if (!comesWithMargin(book)) {
      content = readContent(files, entry.content, book);
      if (!content) continue;
    }
    restored.push({ book, content });
  }
  return restored;
}

const entryOf = (files, name) =>
  typeof name === 'string' && Object.hasOwn(files, name) && files[name] instanceof Uint8Array ? files[name] : undefined;

function parseJson(bytes) {
  if (!bytes) return undefined;
  try {
    return JSON.parse(strFromU8(bytes));
  } catch {
    return undefined;
  }
}

/** A copy of the bytes in an ArrayBuffer of their own, as an imported PDF is stored. */
const ownBuffer = bytes =>
  bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer : bytes.slice().buffer;

/** A book's content as storage keeps it (see storage.js), or undefined if the zip lacks it. */
function readContent(files, descriptor, book) {
  const data = entryOf(files, descriptor?.file);
  if (!data) return undefined;
  if (book.kind === 'pdf') return descriptor.type === 'pdf' ? ownBuffer(data) : undefined;

  const pages = parseJson(data);
  if (!Array.isArray(pages) || !pages.length || !pages.every(page => typeof page === 'string')) return undefined;
  const cleaned = pages.map(cleanPage);
  if (descriptor.type === 'pages') return cleaned;
  if (descriptor.type !== 'epub' || book.kind !== 'epub') return undefined;

  const resources = (Array.isArray(descriptor.resources) ? descriptor.resources : [])
    .filter(resource => typeof resource?.path === 'string' && Object.hasOwn(IMAGE_EXTENSIONS, resource.type) && entryOf(files, resource.file))
    .map(resource => [resource.path, new Blob([entryOf(files, resource.file)], { type: resource.type })]);
  return { pages: cleaned, resources: Object.fromEntries(resources) };
}

const isObject = value => typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value, maxLength) => typeof value === 'string' && value.length > 0 && value.length <= maxLength;
const isCount = (value, min = 0) => Number.isInteger(value) && value >= min;
const isCover = cover => typeof cover === 'string'
  && (STARTER_BOOKS.some(starter => starter.cover === cover)
    || (cover.length <= 2_000_000 && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(cover)));

/** A book record with only the fields Margin uses, each of the right type; null if unusable. */
function cleanBook(raw) {
  if (!isObject(raw) || !isText(raw.id, 200) || !isText(raw.title, 2000)) return null;
  if (raw.id === SAMPLE_BOOK_ID ? raw.kind !== 'sample' : !BOOK_KINDS.includes(raw.kind)) return null;
  if (!isCount(raw.total, 1)) return null;

  const book = {
    id: raw.id,
    title: raw.title,
    kind: raw.kind,
    page: isCount(raw.page, 1) ? Math.min(raw.page, raw.total) : 1,
    total: raw.total,
    notes: cleanList(raw.notes, note => cleanNote(note, raw.id), sameHighlight),
    words: cleanList(raw.words, cleanWord, sameWord),
  };
  if (isText(raw.author, 2000)) book.author = raw.author;
  if (typeof raw.language === 'string' && /^[a-z]{1,8}(-[a-z\d]{1,8})*$/i.test(raw.language)) book.language = raw.language;
  if (raw.direction === 'rtl' || raw.direction === 'ltr') book.direction = raw.direction;
  if (isCover(raw.cover)) book.cover = raw.cover;
  if (Number.isFinite(raw.addedAt)) book.addedAt = raw.addedAt;
  if (Number.isFinite(raw.zoom)) book.zoom = Math.min(ZOOM.max, Math.max(ZOOM.min, raw.zoom));
  const scroll = cleanScroll(raw.scroll);
  if (scroll) book.scroll = scroll;
  return book;
}

/** The usable entries of a list, without repeats. */
function cleanList(raw, clean, same) {
  const list = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    const entry = clean(item);
    if (entry && !list.some(existing => same(existing, entry))) list.push(entry);
  }
  return list;
}

function cleanNote(raw, bookId) {
  if (!isObject(raw) || !isText(raw.id, 200) || !isText(raw.text, 100_000)) return null;
  if (!isCount(raw.page, 1) || !isCount(raw.start) || !isCount(raw.end) || raw.end <= raw.start) return null;
  const { id, page, start, end, text } = raw;
  return { id, bookId, page, start, end, text, note: typeof raw.note === 'string' ? raw.note : '' };
}

function cleanWord(raw) {
  if (!isObject(raw) || !isText(raw.id, 200) || !isText(raw.text, 10_000) || typeof raw.meaning !== 'string') return null;
  if (!isCount(raw.page, 1)) return null;
  const word = { id: raw.id, text: raw.text, meaning: raw.meaning, page: raw.page };
  if (isText(raw.target, 35)) word.target = raw.target;
  return word;
}

/** How far down each page the reader had scrolled: `{ [page]: pixels }`. */
function cleanScroll(raw) {
  if (!isObject(raw)) return null;
  const entries = Object.entries(raw).filter(([page, top]) => /^[1-9]\d{0,5}$/.test(page) && Number.isFinite(top) && top >= 0);
  return entries.length ? Object.fromEntries(entries) : null;
}

/** The same highlight: one entry, or the same passage highlighted twice. */
const sameHighlight = (a, b) => a.id === b.id || (a.page === b.page && a.start === b.start && a.end === b.end);
/** The same saved word, as the translation popup tells: one entry, or the same text in the same language. */
const sameWord = (a, b) => a.id === b.id || (a.text === b.text && a.target === b.target);

const HTML_NS = 'http://www.w3.org/1999/xhtml';
/** What the importers write: the EPUB allowlist, its containers and images. */
const PAGE_ELEMENTS = new Set([...KEPT, 'div', 'img']);
const PAGE_ATTRIBUTES = {
  lang: /^[a-z]{1,8}(-[a-z\d]{1,8})*$/i,
  dir: /^(ltr|rtl|auto)$/,
  class: /^[\w -]*$/,
  title: /^/,
  alt: /^/,
  colspan: /^\d+$/,
  rowspan: /^\d+$/,
  scope: /^(row|col)(group)?$/,
  start: /^-?\d+$/,
  type: /^[1aAiI]$/,
  reversed: /^/,
  value: /^-?\d+$/,
  href: /^(#$|https?:|mailto:)/i,
  target: /^_blank$/,
  rel: /^[\w ]*$/,
  'data-anchor': /^/,
  'data-link-page': /^\d+$/,
  'data-link-anchor': /^/,
  'data-resource': /^/,
};

/**
 * A restored page with anything Margin's importers would not have written
 * taken out: scripts, event handlers, styles, embedded content, and links
 * that reach anywhere but the web or email. Margin's own pages come back
 * unchanged, character for character, so highlights stay where they were.
 */
export function cleanPage(html) {
  const body = new DOMParser().parseFromString(`<!DOCTYPE html><body>${html}`, 'text/html').body;
  let changed = false;
  for (const element of body.querySelectorAll('*')) {
    // Already gone with an element around it.
    if (!body.contains(element)) continue;
    if (element.namespaceURI !== HTML_NS || !PAGE_ELEMENTS.has(element.localName)) {
      element.remove();
      changed = true;
      continue;
    }
    for (const { name, value } of [...element.attributes]) {
      if (Object.hasOwn(PAGE_ATTRIBUTES, name) && PAGE_ATTRIBUTES[name].test(value)) continue;
      element.removeAttribute(name);
      changed = true;
    }
  }
  return changed ? body.innerHTML : html;
}

/**
 * What restoring a backup (from readBackup) changes in a library of `books`.
 * Nothing in the library is removed or replaced:
 *   - a book the library lacks is added, with its content;
 *   - a book it has gains the highlights and saved words it lacks, the
 *     backup's place if that is further on, and the backup's scroll
 *     positions and text size where it has none of its own.
 * Returns `{ changes, books, notes, words }`: `changes` lists `{ book, content }`
 * to store, `book` being a new record or an updated copy of the library's
 * own, and the counts say how many books, highlights and words are added.
 * The library's records are left as they are.
 */
export function planRestore(books, backup) {
  const plan = { changes: [], books: 0, notes: 0, words: 0 };
  for (const { book, content } of backup) {
    const current = books.find(item => item.id === book.id);
    if (!current) {
      plan.changes.push({ book, content });
      plan.books += 1;
      plan.notes += book.notes.length;
      plan.words += book.words.length;
      continue;
    }

    const notes = book.notes.filter(note => !current.notes.some(existing => sameHighlight(existing, note)));
    const words = book.words.filter(word => !current.words.some(existing => sameWord(existing, word)));
    const furtherOn = book.page > current.page && book.page <= current.total;
    const zoom = current.zoom === undefined && book.zoom !== undefined;
    if (!notes.length && !words.length && !furtherOn && !zoom) continue;

    const updated = { ...current, notes: [...current.notes, ...notes], words: [...current.words, ...words] };
    if (furtherOn) updated.page = book.page;
    if (zoom) updated.zoom = book.zoom;
    if (book.scroll) updated.scroll = { ...book.scroll, ...current.scroll };
    plan.changes.push({ book: updated });
    plan.notes += notes.length;
    plan.words += words.length;
  }
  return plan;
}

/** "34 MB", for the space the library takes. */
export function formatBytes(bytes) {
  if (bytes < 1e6) return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
  if (bytes < 1e9) return `${(bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)} MB`;
  return `${(bytes / 1e9).toFixed(1)} GB`;
}

/** "today", "yesterday", "12 days ago" or "never", for when the library was last backed up. */
export function lastBackupText(time, now = Date.now()) {
  if (!time) return 'never';
  const startOfDay = date => new Date(date).setHours(0, 0, 0, 0);
  const days = Math.round((startOfDay(now) - startOfDay(time)) / DAY_MS);
  if (days <= 0) return 'today';
  return days === 1 ? 'yesterday' : `${days} days ago`;
}
