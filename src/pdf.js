/**
 * PDF loading and page rendering with Mozilla PDF.js.
 *
 * Margin uses PDF.js's legacy build, which carries fallbacks for JavaScript
 * that browsers added recently. The modern build calls Map's
 * getOrInsertComputed and Math.sumPrecise, which Safari has only had since
 * 26.2 (December 2025), so on any older iPhone, iPad or Mac every PDF page
 * failed to draw. With the legacy build PDFs need Safari 17.4 (for
 * Promise.withResolvers), as other browsers of the last two years.
 */

import { getDocument, GlobalWorkerOptions, TextLayer } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { inReadingOrder } from './pdf-text.js';

// build.cjs copies the worker and these resources into dist/, next to the
// bundle. They are resolved from the bundle's own URL so the app also works
// from a subfolder, such as a GitHub Pages project site.
const resource = path => new URL(path, import.meta.url).href;
GlobalWorkerOptions.workerSrc = resource('./pdf.worker.min.mjs');
const RESOURCES = {
  cMapUrl: resource('./cmaps/'),
  cMapPacked: true,
  standardFontDataUrl: resource('./standard_fonts/'),
  wasmUrl: resource('./wasm/'),
};

/** Device pixels per CSS pixel, capped to keep canvases a reasonable size. */
const MAX_PIXEL_RATIO = 2;

/** PDF.js takes ownership of (detaches) the buffer it is given, so pass a copy. */
const copyOf = data => new Uint8Array(data.slice(0));

export function loadPdf(data) {
  return getDocument({ data: copyOf(data), ...RESOURCES }).promise;
}

/** Frees a document's worker resources once the reader moves to another book. */
export function closePdf(pdf) {
  pdf?.loadingTask.destroy().catch(error => console.error(error));
}

export async function countPdfPages(data) {
  const task = getDocument({ data: copyOf(data), ...RESOURCES });
  try {
    return (await task.promise).numPages;
  } finally {
    await task.destroy();
  }
}

let activeRender = null;

/**
 * Draws a page into `container`: a canvas with the page's appearance, and on
 * top of it PDF.js's transparent text layer, which makes the text selectable.
 *
 * The page is scaled to `width` CSS pixels, times `zoom`. Starting a new
 * render cancels the previous one. Resolves with whether the page has any
 * selectable text, or null if `isStale()` reports the render was superseded.
 */
export async function renderPdfPage(pdf, pageNumber, container, { width, zoom, isStale }) {
  activeRender?.cancel();
  activeRender = null;

  const page = await pdf.getPage(pageNumber);
  if (isStale()) return null;

  const scale = (width / page.getViewport({ scale: 1 }).width) * zoom;
  const viewport = page.getViewport({ scale });
  container.style.width = `${viewport.width}px`;
  container.style.height = `${viewport.height}px`;
  // The text layer stylesheet sizes text from these.
  container.style.setProperty('--scale-factor', scale);
  container.style.setProperty('--total-scale-factor', scale);

  const canvas = document.createElement('canvas');
  const textLayer = document.createElement('div');
  textLayer.className = 'textLayer';
  container.append(canvas, textLayer);

  const ratio = Math.min(devicePixelRatio || 1, MAX_PIXEL_RATIO);
  canvas.width = Math.floor(viewport.width * ratio);
  canvas.height = Math.floor(viewport.height * ratio);
  canvas.style.width = `${viewport.width}px`;
  canvas.style.height = `${viewport.height}px`;

  const textContent = await page.getTextContent();
  if (isStale()) return null;
  // Right-to-left lines that the PDF draws backwards are put in reading order.
  textContent.items = inReadingOrder(textContent.items);

  activeRender = page.render({ canvas, viewport, transform: [ratio, 0, 0, ratio, 0, 0] });
  await Promise.all([
    activeRender.promise,
    new TextLayer({ textContentSource: textContent, container: textLayer, viewport }).render(),
  ]);
  return textContent.items.some(item => item.str?.trim());
}
