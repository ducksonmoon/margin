/** The page view: opening books, rendering pages, navigation and text size. */

import { bookDirection, markBlockDirections, sampleText } from './direction.js';
import { $, toast } from './dom.js';
import { closeDrawers } from './drawers.js';
import { clearHighlights, paintHighlights } from './highlights.js';
import { closePdf, loadPdf, renderPdfPage } from './pdf.js';
import { SAMPLE_BOOK_ID, SAMPLE_PAGES } from './sample-book.js';
import { closeSelection } from './selection.js';
import { downloadStarterBook, isStarterBook } from './starter-books.js';
import { persist, state } from './state.js';
import { addBook, loadContent, preferences } from './storage.js';
import { closeTranslation } from './translation-popup.js';

/** Text size of HTML pages at 100% zoom. */
const BASE_FONT_PX = 21;
const ZOOM = { min: 0.7, max: 2, step: 0.1 };
/** PDF pages fit the window's width within these limits, before zoom. */
const PDF_WIDTH = { min: 240, max: 1100 };
const SCROLL_SAVE_DELAY_MS = 300;
const RESIZE_DELAY_MS = 180;

/** Incremented by every render, so a slower earlier render can tell it was superseded. */
let renderGeneration = 0;
/** True while a page is being replaced; its scroll events are not the reader scrolling. */
let pageLoading = false;
/** The position the last render scrolled to, whose scroll event arrives a frame later. */
let restoredScrollTop = null;
/** Object URLs for the open book's images, created as pages need them. */
const resourceUrls = new Map();
const renderListeners = [];

const zoomOf = book => book.zoom ?? 1;

export async function openBook(id) {
  if (id === state.book?.id) {
    closeDrawers();
    return;
  }
  const book = state.books.find(item => item.id === id);
  if (!book) return;

  let content;
  try {
    content = await loadBookContent(book);
  } catch (error) {
    console.error(error);
    toast(isStarterBook(book)
      ? 'This book could not be downloaded. Check your connection and try again.'
      : 'This book could not be opened. Try an unlocked PDF or another file.');
    return;
  }

  closeDrawers();
  closeTranslation();
  closePdf(state.pdf);
  releaseResources();
  state.book = book;
  state.pdf = content.pdf ?? null;
  state.pages = content.pages ?? null;
  state.resources = content.resources ?? {};
  const { lang, dir } = state.pages
    ? bookDirection({ language: book.language, direction: book.direction, text: sampleText(state.pages) })
    : { lang: book.language || null, dir: null };
  state.lang = lang;
  state.dir = dir;
  preferences.set('last', id);
  $('bookname').textContent = book.title;
  await renderPage();
}

/** `{ pdf }` with a PDF.js document, or `{ pages, resources }` with HTML pages and their images. */
async function loadBookContent(book) {
  if (book.id === SAMPLE_BOOK_ID) return { pages: SAMPLE_PAGES };
  let content = await loadContent(book.id);
  if (!content && isStarterBook(book)) content = await importStarterBook(book);
  if (!content) throw new Error(`No stored content for book ${book.id}`);
  if (book.kind === 'pdf') return { pdf: await loadPdf(content) };
  // Text books, and EPUBs imported before images were supported, store only their pages.
  return Array.isArray(content) ? { pages: content } : content;
}

/** A starter book's first opening: download it, then keep it like a book the reader added. */
async function importStarterBook(book) {
  toast(`Downloading “${book.title}”. This happens only once.`);
  const content = await downloadStarterBook(book);
  book.total = content.pages.length;
  book.page = Math.min(book.page, book.total);
  try {
    await addBook(book, content);
  } catch (error) {
    // Still readable now; it downloads again next time.
    console.error(error);
    toast('Could not save this book. Browser storage may be full.');
  }
  return content;
}

function resourceUrl(path) {
  if (!resourceUrls.has(path) && state.resources[path]) {
    resourceUrls.set(path, URL.createObjectURL(state.resources[path]));
  }
  return resourceUrls.get(path);
}

function releaseResources() {
  for (const url of resourceUrls.values()) URL.revokeObjectURL(url);
  resourceUrls.clear();
}

/** Attaches the page's images and waits until they are drawn, so its height is final. */
async function loadImages(paper) {
  const images = [...paper.querySelectorAll('img[data-resource]')];
  for (const image of images) {
    const url = resourceUrl(image.dataset.resource);
    if (url) image.src = url;
  }
  await Promise.allSettled(images.map(image => image.decode()));
}

/** Calls `listener()` after each page is rendered, with its highlights and scroll position in place. */
export function onPageRendered(listener) {
  renderListeners.push(listener);
}

/** Renders the open book's current page and restores its highlights and scroll position. */
export async function renderPage() {
  const book = state.book;
  if (!book) return;
  const generation = ++renderGeneration;
  const isStale = () => generation !== renderGeneration;

  pageLoading = true;
  closeSelection();
  clearHighlights();
  updateControls(book);
  const paper = $('paper');
  paper.className = state.pdf ? 'pdf' : '';
  setLanguage(paper, state.lang, state.dir);
  paper.replaceChildren();

  try {
    if (state.pdf) {
      const hasText = await renderPdfPage(state.pdf, book.page, paper, {
        width: availablePdfWidth(),
        zoom: zoomOf(book),
        isStale,
      });
      if (hasText === false) {
        toast('This page has no selectable text. Scanned PDFs need OCR before highlighting or translating.');
      }
    } else {
      paper.style.width = '';
      paper.style.height = '';
      paper.style.setProperty('--font', `${BASE_FONT_PX * zoomOf(book)}px`);
      paper.innerHTML = state.pages[book.page - 1];
      markBlockDirections(paper);
      // The saved scroll position is only right once images take their space.
      await loadImages(paper);
    }
    if (isStale()) return;
    paintHighlights();
    restoredScrollTop = book.scroll?.[book.page] ?? 0;
    $('scroller').scrollTop = restoredScrollTop;
    pageLoading = false;
    for (const listener of renderListeners) listener();
  } catch (error) {
    if (isStale()) return;
    console.error(error);
    setLanguage(paper, null, null);
    paper.textContent = 'This page could not be rendered. Try another page or reopen the book.';
    toast('Page rendering failed.');
  } finally {
    if (!isStale()) pageLoading = false;
  }
}

/** Sets or removes an element's `lang` and `dir`. */
function setLanguage(element, lang, dir) {
  if (lang) element.lang = lang;
  else element.removeAttribute('lang');
  if (dir) element.dir = dir;
  else element.removeAttribute('dir');
}

function updateControls(book) {
  $('pagenum').value = book.page;
  $('pagenum').max = book.total;
  $('total').textContent = `/ ${book.total}`;
  $('prev').disabled = book.page === 1;
  $('next').disabled = book.page === book.total;
  $('smaller').disabled = zoomOf(book) <= ZOOM.min;
  $('larger').disabled = zoomOf(book) >= ZOOM.max;
}

/** The scroller's inner width, so a PDF page fits the window at 100% zoom. */
function availablePdfWidth() {
  const scroller = $('scroller');
  const style = getComputedStyle(scroller);
  const inner = scroller.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  return Math.min(PDF_WIDTH.max, Math.max(PDF_WIDTH.min, inner));
}

export async function goToPage(page) {
  const book = state.book;
  if (!book) return;
  if (!Number.isFinite(page) || page < 1 || page > book.total) {
    $('pagenum').value = book.page;
    return;
  }
  book.page = Math.floor(page);
  // Show the page first: a failed save must not stop the reader turning pages.
  await renderPage();
  persist(book);
}

/**
 * Follows a link within an EPUB: the table of contents, a footnote or its
 * back link. It lands on the element linked to, or else at the top of its
 * page rather than where the reader last left that page.
 */
async function followLink(event) {
  const link = event.target.closest('a[data-link-page]');
  if (!link) return;
  event.preventDefault();
  const book = state.book;
  const page = Number(link.dataset.linkPage);
  if (page !== book.page) await goToPage(page);
  if (state.book !== book || book.page !== page) return;

  const anchor = link.dataset.linkAnchor;
  const target = anchor && [...$('paper').querySelectorAll('[data-anchor]')]
    .find(element => element.dataset.anchor === anchor);
  if (target) target.scrollIntoView({ block: 'start' });
  else $('scroller').scrollTop = 0;
}

export function changeZoom(direction) {
  const book = state.book;
  if (!book) return;
  const stepped = Math.round((zoomOf(book) + direction * ZOOM.step) * 10) / 10;
  const zoom = Math.min(ZOOM.max, Math.max(ZOOM.min, stepped));
  if (zoom === zoomOf(book)) return;
  book.zoom = zoom;
  renderPage();
  persist(book);
}

let scrollTimer;

/** Remembers how far down each page the reader has scrolled. */
function handleScroll() {
  const top = $('scroller').scrollTop;
  // While a page is replaced the browser briefly clamps the position to 0;
  // saving that would lose the reader's place on the page.
  if (pageLoading || top === restoredScrollTop) return;
  restoredScrollTop = null;

  // The toolbar and popup are positioned for the old scroll position.
  closeSelection();
  const book = state.book;
  if (!book) return;
  const page = book.page;
  clearTimeout(scrollTimer);
  scrollTimer = setTimeout(() => {
    book.scroll ??= {};
    if (book.scroll[page] === top) return;
    book.scroll[page] = top;
    persist(book);
  }, SCROLL_SAVE_DELAY_MS);
}

let resizeTimer;

function handleResize() {
  closeTranslation();
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    // Text pages reflow on their own; PDF pages are redrawn to fit.
    if (state.pdf) renderPage();
    else closeSelection();
  }, RESIZE_DELAY_MS);
}

export function initReader() {
  $('prev').onclick = () => goToPage(state.book.page - 1);
  $('next').onclick = () => goToPage(state.book.page + 1);
  $('pagenum').onchange = event => goToPage(Number(event.target.value));
  $('smaller').onclick = () => changeZoom(-1);
  $('larger').onclick = () => changeZoom(1);
  $('paper').addEventListener('click', followLink);
  $('scroller').addEventListener('scroll', handleScroll);
  window.addEventListener('resize', handleResize);
}
