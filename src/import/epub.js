/**
 * Reads the text of an EPUB: its title and one HTML page per chapter, in
 * reading order. Images, styles and complex layouts are left out.
 */

import { strFromU8, unzipSync } from 'fflate';
import { escapeHtml } from '../dom.js';

/** Elements whose text becomes a block on the page. */
const TEXT_BLOCKS = 'h1,h2,h3,h4,h5,h6,p,pre,li,blockquote';

/** Media and fonts are never read, so they are not unzipped. */
const SKIPPED_FILES = /\.(jpe?g|png|gif|webp|svg|bmp|tiff?|mp3|mp4|m4a|ogg|webm|ttf|otf|woff2?)$/i;

export function parseEpub(data) {
  const files = unzipSync(new Uint8Array(data), { filter: file => !SKIPPED_FILES.test(file.name) });

  const readXml = path => {
    if (!files[path]) throw new Error(`Missing EPUB content: ${path}`);
    return new DOMParser().parseFromString(strFromU8(files[path]), 'application/xml');
  };

  // META-INF/container.xml points at the package (.opf) file, which lists
  // every file (the manifest) and the chapters' reading order (the spine).
  const container = readXml('META-INF/container.xml');
  const packagePath = elements(container, 'rootfile')[0]?.getAttribute('full-path');
  const packageDocument = readXml(packagePath);
  const baseDirectory = packagePath.slice(0, packagePath.lastIndexOf('/') + 1);
  const manifest = new Map(
    elements(packageDocument, 'item').map(item => [item.getAttribute('id'), item.getAttribute('href')]),
  );

  const pages = [];
  for (const spineItem of elements(packageDocument, 'itemref')) {
    const href = manifest.get(spineItem.getAttribute('idref'));
    if (!href) continue;
    const path = decodeURIComponent(new URL(baseDirectory + href, 'https://epub.local/').pathname.slice(1));
    if (!files[path]) continue;
    const page = chapterToHtml(strFromU8(files[path]));
    if (page) pages.push(page);
  }
  if (!pages.length) throw new Error('No readable EPUB chapters');

  const title = elements(packageDocument, 'title')[0]?.textContent.trim() ?? '';
  return { title, pages };
}

/** Elements by local name, whatever namespace prefix the EPUB uses. */
function elements(document, localName) {
  return [...document.getElementsByTagNameNS('*', localName)];
}

/** Rebuilds a chapter from the text of its headings, paragraphs and lists. */
function chapterToHtml(markup) {
  const document = new DOMParser().parseFromString(markup, 'text/html');
  document.querySelectorAll('script,style,nav').forEach(element => element.remove());
  return [...document.body.querySelectorAll(TEXT_BLOCKS)]
    // A paragraph inside a list item or quote is already part of its text.
    .filter(element => !element.parentElement.closest('pre,li,blockquote'))
    .filter(element => element.textContent.trim())
    .map(element => {
      const tag = blockTag(element.tagName);
      return `<${tag}>${escapeHtml(element.textContent)}</${tag}>`;
    })
    .join('');
}

function blockTag(tagName) {
  if (['H1', 'H2', 'H3', 'PRE', 'BLOCKQUOTE'].includes(tagName)) return tagName.toLowerCase();
  if (['H4', 'H5', 'H6'].includes(tagName)) return 'h3';
  return 'p';
}
