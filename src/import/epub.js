/**
 * Imports an EPUB: its title, author and cover, one page per chapter in
 * reading order, and the images those chapters show.
 *
 * Chapters are rebuilt from an allowlist of elements, so a book keeps its
 * structure (headings, emphasis, lists, tables, figures, images, links and
 * footnotes) while scripts, styles, forms and anything that could reach the
 * network are dropped. The publisher's CSS is not applied: pages take the
 * reader's typography, themes and text size like any other book.
 *
 * Each chapter is a page, except long ones, which are split before a heading
 * or between blocks, so turning pages and the page count stay meaningful.
 *
 * Images are returned as Blobs keyed by their path in the EPUB; pages refer
 * to them with `data-resource` and the reader attaches them when it renders.
 * Links within the book become `data-link-page` (and `data-link-anchor`),
 * and the elements they point to carry `data-anchor`.
 */

import { strFromU8, unzipSync } from 'fflate';

/** Base URL for resolving paths inside the EPUB; it is never fetched. */
const ROOT = 'https://epub.local/';
const XML_NS = 'http://www.w3.org/XML/1998/namespace';
const XLINK_NS = 'http://www.w3.org/1999/xlink';
const ELEMENT_NODE = 1;
const TEXT_NODE = 3;
const CDATA_NODE = 4;

/** Audio, video and fonts are never shown, so they are not unzipped. */
const SKIPPED_FILES = /\.(mp3|mp4|m4a|m4v|ogg|oga|webm|wav|ttf|otf|woff2?|eot)$/i;

/** Used when the manifest does not give an image's media type. */
const IMAGE_TYPES = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
};

/** Elements kept as they are. The library backup checks restored pages against these too. */
export const KEPT = new Set([
  'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'hr', 'br',
  'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'figure', 'figcaption',
  'table', 'caption', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
  'a', 'em', 'i', 'strong', 'b', 'u', 's', 'del', 'ins', 'mark', 'small', 'sub', 'sup',
  'code', 'kbd', 'samp', 'var', 'cite', 'q', 'abbr', 'dfn', 'ruby', 'rt', 'rp', 'span',
]);

/** Generic containers: kept as a paragraph when they only hold text, else as a div. */
const CONTAINERS = new Set(['div', 'section', 'article', 'aside', 'header', 'footer', 'main', 'nav', 'center', 'address', 'hgroup']);

/** Dropped together with everything inside them. */
const DROPPED = new Set([
  'head', 'title', 'script', 'style', 'link', 'meta', 'template', 'noscript',
  'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'form', 'input', 'button',
  'select', 'textarea', 'audio', 'video', 'source', 'track', 'canvas', 'map', 'area',
]);

/** Block-level elements, which cannot sit inside a paragraph. */
const BLOCKS = new Set([
  ...CONTAINERS, 'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'hr',
  'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'figure', 'figcaption', 'table',
]);

/** Containers whose children are all blocks, so whitespace between them is dropped. */
const BLOCK_ONLY = new Set(['ul', 'ol', 'dl', 'table', 'thead', 'tbody', 'tfoot', 'tr']);

/** A chapter longer than this many characters of text is split into pages. */
const LONG_CHAPTER = 18000;
/** About how much text each page of a split chapter holds. */
const PAGE_TEXT = 12000;

/** Kept even without content: they hold layout or table structure. */
const KEEP_EMPTY = new Set(['br', 'hr', 'td', 'th', 'tr', 'thead', 'tbody', 'tfoot']);

/** Extra attributes kept per element, each with the values it accepts. */
const ATTRIBUTES = {
  td: { colspan: /^\d+$/, rowspan: /^\d+$/ },
  th: { colspan: /^\d+$/, rowspan: /^\d+$/, scope: /^(row|col)(group)?$/ },
  ol: { start: /^-?\d+$/, type: /^[1aAiI]$/, reversed: /^.*$/ },
  li: { value: /^-?\d+$/ },
  a: { title: /^.*$/s },
  abbr: { title: /^.*$/s },
};

export function parseEpub(data) {
  const files = unzipSync(new Uint8Array(data), { filter: file => !SKIPPED_FILES.test(file.name) });
  const readText = path => {
    if (!files[path]) throw new Error(`Missing EPUB content: ${path}`);
    return strFromU8(files[path]);
  };

  // META-INF/container.xml points at the package (.opf) file, which lists
  // every file (the manifest) and the chapters' reading order (the spine).
  const container = parseXml(readText('META-INF/container.xml'));
  const packagePath = elements(container, 'rootfile')[0]?.getAttribute('full-path');
  const packageDocument = parseXml(readText(packagePath));

  const manifest = new Map();
  for (const item of elements(packageDocument, 'item')) {
    manifest.set(item.getAttribute('id'), {
      path: locate(item.getAttribute('href') ?? '', packagePath)?.path,
      type: item.getAttribute('media-type') ?? '',
      properties: (item.getAttribute('properties') ?? '').split(/\s+/),
    });
  }

  const book = {
    files,
    mediaTypes: new Map([...manifest.values()].map(item => [item.path, item.type])),
    output: document.implementation.createHTMLDocument(''),
    resources: {},
    /** `path#anchor` of every place a link points to. */
    linkTargets: new Set(),
    /** The direction the first chapter to declare one gives its `<html>` or `<body>`. */
    direction: null,
  };

  const chapters = [];
  for (const spineItem of elements(packageDocument, 'itemref')) {
    const item = manifest.get(spineItem.getAttribute('idref'));
    if (!item?.path || !files[item.path]) continue;
    const root = cleanChapter(strFromU8(files[item.path]), item.path, book);
    if (hasContent(root)) chapters.push({ path: item.path, root });
  }
  if (!chapters.length) throw new Error('No readable EPUB chapters');

  const cover = findCover(packageDocument, manifest, chapters, book);
  const pages = chapters.flatMap(({ path, root }) => splitChapter(root, book.output).map(part => ({ path, root: part })));
  const progression = elements(packageDocument, 'spine')[0]?.getAttribute('page-progression-direction');
  return {
    title: firstText(packageDocument, 'title'),
    author: firstText(packageDocument, 'creator'),
    language: firstText(packageDocument, 'language'),
    // The chapters' own markup says how their text runs; the order of pages is the next best sign.
    direction: book.direction ?? (['rtl', 'ltr'].includes(progression) ? progression : null),
    cover,
    pages: linkPages(pages, book.linkTargets),
    resources: book.resources,
  };
}

function parseXml(text) {
  return new DOMParser().parseFromString(text, 'application/xml');
}

/** Chapters are XHTML; a few are malformed, and those are read as HTML instead. */
function parseChapter(markup) {
  const xhtml = new DOMParser().parseFromString(markup, 'application/xhtml+xml');
  if (xhtml.body && !xhtml.getElementsByTagName('parsererror').length) return xhtml;
  return new DOMParser().parseFromString(markup, 'text/html');
}

/** Elements by local name, whatever namespace prefix the EPUB uses. */
function elements(node, localName) {
  return [...node.getElementsByTagNameNS('*', localName)];
}

function firstText(document, localName) {
  return elements(document, localName)[0]?.textContent.trim() ?? '';
}

/** Resolves a link or source against the file it appears in. */
function locate(href, fromPath) {
  try {
    const url = new URL(href, ROOT + fromPath);
    return { path: decodeURIComponent(url.pathname.slice(1)), anchor: decodeURIComponent(url.hash.slice(1)) };
  } catch {
    return null;
  }
}

function imageType(path, book) {
  const type = book.mediaTypes.get(path) || IMAGE_TYPES[path.split('.').pop().toLowerCase()];
  return type?.startsWith('image/') ? type : null;
}

const hasText = node => /[^ \t\n\r\f]/.test(node.textContent);
const hasContent = element => hasText(element) || element.localName === 'img' || element.querySelector('img') !== null;
const nameOf = element => element.localName.toLowerCase();

const isContent = node => (node.nodeType === ELEMENT_NODE ? hasContent(node) : hasText(node));

/** Rebuilds one chapter's body from the allowlist. */
function cleanChapter(markup, path, book) {
  const chapter = parseChapter(markup);
  book.direction ??= declaredDirection(chapter.body) ?? declaredDirection(chapter.documentElement);
  const root = book.output.createElement('div');
  cleanChildren(chapter.body, root, { ...book, path, pre: false });
  for (const image of root.querySelectorAll('img')) {
    if (isStandalone(image, root)) image.classList.add('standalone');
    else if (isInitial(image, root)) image.classList.add('initial');
  }
  return root;
}

/**
 * Whether an image has its line to itself, like an illustration or a cover,
 * rather than sitting in a sentence. Blocks beside it, such as a figure's
 * caption, do not count; text or another image does.
 */
function isStandalone(image, root) {
  for (let node = image; ; node = node.parentNode) {
    const parent = node.parentNode;
    const alone = [...parent.childNodes].every(sibling => sibling === node
      || (sibling.nodeType === ELEMENT_NODE && BLOCKS.has(nameOf(sibling))) || !isContent(sibling));
    if (!alone) return false;
    // Climb out of inline wrappers such as a link around the image.
    if (parent === root || BLOCKS.has(nameOf(parent))) return true;
  }
}

/** 'rtl' or 'ltr' when an element declares it, else null. */
function declaredDirection(element) {
  const dir = element?.getAttribute('dir')?.toLowerCase();
  return dir === 'rtl' || dir === 'ltr' ? dir : null;
}

function cleanChildren(source, target, context) {
  for (const child of source.childNodes) cleanNode(child, target, context);
}

function cleanNode(node, target, context) {
  if (node.nodeType === TEXT_NODE || node.nodeType === CDATA_NODE) {
    appendText(node.data, target, context);
    return;
  }
  if (node.nodeType !== ELEMENT_NODE) return;

  const name = nameOf(node);
  if (DROPPED.has(name) || node.hasAttribute('hidden')) return;
  if (name === 'img') {
    appendImage(node.getAttribute('src'), node.getAttribute('alt'), target, context);
    return;
  }
  if (name === 'svg') {
    // Covers are often an SVG that only wraps an image.
    for (const image of elements(node, 'image')) {
      const href = image.getAttributeNS(XLINK_NS, 'href') || image.getAttribute('href');
      appendImage(href, node.getAttribute('aria-label'), target, context);
    }
    return;
  }

  const tag = outputTag(name, node);
  if (!tag) {
    // Unknown or presentational (font, big, math…): keep only the content.
    cleanChildren(node, target, context);
    return;
  }
  const element = context.output.createElement(tag);
  copyAttributes(node, element, tag, context);
  cleanChildren(node, element, tag === 'pre' ? { ...context, pre: true } : context);

  if (!KEEP_EMPTY.has(tag) && !hasContent(element)) {
    // Keep link targets, its own and those nested in it, even when the
    // element itself had nothing to show.
    for (const anchored of [element, ...element.querySelectorAll('[data-anchor]')]) {
      if (!anchored.hasAttribute('data-anchor')) continue;
      const marker = context.output.createElement('span');
      marker.setAttribute('data-anchor', anchored.getAttribute('data-anchor'));
      target.append(marker);
    }
    return;
  }
  target.append(tag === 'table' ? scrollable(element, context) : element);
}

function outputTag(name, node) {
  const holdsBlocks = [...node.children].some(child => BLOCKS.has(nameOf(child)));
  if (name === 'p') return holdsBlocks ? 'div' : 'p';
  if (KEPT.has(name)) return name;
  // Many EPUBs write paragraphs as divs; give those paragraph spacing.
  if (CONTAINERS.has(name)) return !holdsBlocks && hasText(node) ? 'p' : 'div';
  return null;
}

function appendText(text, target, context) {
  if (context.pre) {
    target.append(text);
    return;
  }
  // Collapse layout whitespace as the browser would, but keep no-break spaces.
  const collapsed = text.replace(/[ \t\n\r\f]+/g, ' ');
  if (collapsed === ' ' && BLOCK_ONLY.has(nameOf(target))) return;
  target.append(collapsed);
}

function appendImage(source, alt, target, context) {
  source = source?.trim();
  // Remote and data: images are never loaded.
  if (!source || /^[a-z][a-z\d+.-]*:/i.test(source)) return;
  const path = locate(source, context.path)?.path;
  const type = path && imageType(path, context);
  if (!type || !context.files[path]) return;

  context.resources[path] ??= new Blob([context.files[path]], { type });
  const image = context.output.createElement('img');
  image.setAttribute('data-resource', path);
  image.setAttribute('alt', alt ?? '');
  target.append(image);
}

function copyAttributes(source, element, tag, context) {
  const lang = source.getAttributeNS(XML_NS, 'lang') || source.getAttribute('lang');
  if (lang) element.setAttribute('lang', lang);
  const dir = source.getAttribute('dir')?.toLowerCase();
  if (['ltr', 'rtl', 'auto'].includes(dir)) element.setAttribute('dir', dir);
  const id = source.getAttribute('id');
  if (id) element.setAttribute('data-anchor', id);

  for (const [name, valid] of Object.entries(ATTRIBUTES[tag] ?? {})) {
    const value = source.getAttribute(name);
    if (value !== null && valid.test(value)) element.setAttribute(name, value);
  }
  if (tag === 'a') linkTo(source.getAttribute('href') || source.getAttributeNS(XLINK_NS, 'href'), element, context);
}

function linkTo(href, element, context) {
  href = href?.trim();
  if (!href) return;
  if (/^(https?:|mailto:)/i.test(href)) {
    element.setAttribute('href', href);
    element.setAttribute('target', '_blank');
    element.setAttribute('rel', 'noopener noreferrer');
    return;
  }
  // javascript:, data: and every other scheme are dropped.
  if (/^[a-z][a-z\d+.-]*:/i.test(href)) return;
  const target = locate(href, context.path);
  if (!target) return;
  element.setAttribute('data-target-path', target.path);
  if (target.anchor) element.setAttribute('data-target-anchor', target.anchor);
  context.linkTargets.add(`${target.path}#${target.anchor}`);
}

/** Wide tables scroll sideways instead of widening the page. */
function scrollable(table, context) {
  const wrapper = context.output.createElement('div');
  wrapper.className = 'table-scroll';
  wrapper.append(table);
  return wrapper;
}

/** Splits a long chapter into pages between its top-level blocks. */
function splitChapter(root, output) {
  if (root.textContent.length <= LONG_CHAPTER) return [root];
  openWrappers(root, output);

  const pages = [];
  let page = null;
  let length = 0;
  for (const child of [...root.childNodes]) {
    const size = child.textContent.length;
    // Turn the page when this block would overfill it, or earlier when a
    // new section starts and the page already holds a fair amount.
    if (length > 0 && (length + size > PAGE_TEXT || (length >= PAGE_TEXT / 3 && startsSection(child)))) page = null;
    if (!page) {
      page = output.createElement('div');
      pages.push(page);
      length = 0;
    }
    page.append(child);
    length += size;
  }
  return pages;
}

/**
 * Unwraps plain divs too long for one page, such as a section around the
 * whole chapter, so their blocks can go to separate pages.
 */
function openWrappers(root, output) {
  let opened = true;
  while (opened) {
    opened = false;
    for (const child of [...root.children]) {
      const plain = child.localName === 'div'
        && [...child.attributes].every(attribute => attribute.name === 'data-anchor');
      if (!plain || child.textContent.length <= PAGE_TEXT) continue;
      if (child.hasAttribute('data-anchor')) {
        const marker = output.createElement('span');
        marker.setAttribute('data-anchor', child.getAttribute('data-anchor'));
        child.before(marker);
      }
      child.replaceWith(...child.childNodes);
      opened = true;
    }
  }
}

/**
 * Whether an image is a decorated first letter: its alt text is that one
 * letter, and it opens a paragraph whose text goes on after it. Publishers
 * float these with their own CSS, which is not applied, so the reader's
 * stylesheet sets them as drop caps instead.
 */
function isInitial(image, root) {
  if (!/^\p{L}$/u.test(image.getAttribute('alt'))) return false;
  for (let node = image; ; node = node.parentNode) {
    for (let sibling = node.previousSibling; sibling; sibling = sibling.previousSibling) {
      if (isContent(sibling)) return false;
    }
    const parent = node.parentNode;
    if (parent === root || BLOCKS.has(nameOf(parent))) return hasText(parent);
  }
}

/** Whether a block begins with a heading, perhaps inside divs or after an anchor. */
function startsSection(node) {
  let element = node.nodeType === ELEMENT_NODE ? node : null;
  while (element && (element.localName === 'div' || (element.localName === 'span' && !hasContent(element)))) {
    element = element.localName === 'div' ? element.firstElementChild : element.nextElementSibling;
  }
  return Boolean(element && /^h[1-3]$/.test(element.localName));
}

/**
 * Points links at page numbers now that every page is known, keeps only the
 * anchors something links to, and returns each page's HTML.
 */
function linkPages(pages, linkTargets) {
  // A chapter's first page, and the page each anchor ended up on.
  const pageOf = new Map();
  pages.forEach(({ path, root }, index) => {
    const keys = [path, ...[...root.querySelectorAll('[data-anchor]')].map(element => `${path}#${element.getAttribute('data-anchor')}`)];
    for (const key of keys) {
      if (!pageOf.has(key)) pageOf.set(key, index + 1);
    }
  });

  return pages.map(({ path, root }) => {
    for (const link of root.querySelectorAll('a[data-target-path]')) {
      const targetPath = link.getAttribute('data-target-path');
      const anchor = link.getAttribute('data-target-anchor');
      const page = (anchor ? pageOf.get(`${targetPath}#${anchor}`) : undefined) ?? pageOf.get(targetPath);
      link.removeAttribute('data-target-path');
      link.removeAttribute('data-target-anchor');
      // A link to a file that is not a chapter stays as plain text.
      if (!page) continue;
      link.setAttribute('href', '#');
      link.setAttribute('data-link-page', page);
      if (anchor) link.setAttribute('data-link-anchor', anchor);
    }
    for (const target of root.querySelectorAll('[data-anchor]')) {
      if (!linkTargets.has(`${path}#${target.getAttribute('data-anchor')}`)) target.removeAttribute('data-anchor');
    }
    // Spans are only worth keeping for an anchor or a language.
    for (const span of root.querySelectorAll('span:not([data-anchor]):not([lang]):not([dir])')) {
      span.replaceWith(...span.childNodes);
    }
    return root.innerHTML.trim();
  });
}

/**
 * The cover image: declared in the manifest (EPUB 3) or metadata (EPUB 2),
 * or else the image on a first page that has hardly any text.
 */
function findCover(packageDocument, manifest, chapters, book) {
  const items = [...manifest.values()];
  const coverId = elements(packageDocument, 'meta')
    .find(meta => meta.getAttribute('name') === 'cover')
    ?.getAttribute('content');
  const declared = items.find(item => item.properties.includes('cover-image')) ?? manifest.get(coverId);

  const firstPage = chapters[0].root;
  const path = declared?.path
    ?? (firstPage.textContent.trim().length < 100 ? firstPage.querySelector('img')?.getAttribute('data-resource') : null);
  const type = path && imageType(path, book);
  if (!type || !book.files[path]) return null;
  return book.resources[path] ?? new Blob([book.files[path]], { type });
}
