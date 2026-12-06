/** The page view: opening books, rendering pages, navigation and text size. */

import { $, toast } from './dom.js';
import { closeDrawers } from './drawers.js';
import { clearHighlights, paintHighlights } from './highlights.js';
import { closePdf, loadPdf, renderPdfPage } from './pdf.js';
import { SAMPLE_BOOK_ID, SAMPLE_PAGES } from './sample-book.js';
import { closeSelection } from './selection.js';
import { persist, state } from './state.js';
import { loadContent, preferences } from './storage.js';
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
    toast('This book could not be opened. Try an unlocked PDF or another file.');
    return;
  }

  closeDrawers();
  closeTranslation();
  closePdf(state.pdf);
  state.book = book;
  state.pdf = book.kind === 'pdf' ? content : null;
  state.pages = book.kind === 'pdf' ? null : content;
  preferences.set('last', id);
  $('bookname').textContent = book.title;
  await renderPage();
}

/** A PDF.js document for PDFs; an array of HTML pages for everything else. */
async function loadBookContent(book) {
  if (book.id === SAMPLE_BOOK_ID) return SAMPLE_PAGES;
  const content = await loadContent(book.id);
  if (!content) throw new Error(`No stored content for book ${book.id}`);
  return book.kind === 'pdf' ? loadPdf(content) : content;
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
    }
    if (isStale()) return;
    paintHighlights();
    restoredScrollTop = book.scroll?.[book.page] ?? 0;
    $('scroller').scrollTop = restoredScrollTop;
  } catch (error) {
    if (isStale()) return;
    console.error(error);
    paper.textContent = 'This page could not be rendered. Try another page or reopen the book.';
    toast('Page rendering failed.');
  } finally {
    if (!isStale()) pageLoading = false;
  }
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
  $('scroller').addEventListener('scroll', handleScroll);
  window.addEventListener('resize', handleResize);
}
