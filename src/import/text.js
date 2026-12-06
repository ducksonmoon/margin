/**
 * Turns plain text and Markdown into the HTML pages the reader displays.
 * Everything from the file is escaped first, so imported text can never
 * inject markup.
 */

import { escapeHtml } from '../dom.js';

/** A page grows block by block until it passes this many characters of HTML. */
const PAGE_LENGTH = 5500;

/** Splits plain text or Markdown into pages of HTML. Throws if nothing is readable. */
export function textToPages(text, { markdown = false } = {}) {
  const normalized = text.replace(/\r\n?/g, '\n');
  const blocks = markdown ? markdownBlocks(normalized) : plainTextBlocks(normalized);
  if (!blocks.length) throw new Error('The file has no readable text');
  return paginate(blocks);
}

/** Groups blocks into pages of roughly PAGE_LENGTH characters. */
export function paginate(blocks) {
  const pages = [];
  for (const block of blocks) {
    if (!pages.length || pages.at(-1).length > PAGE_LENGTH) pages.push('');
    pages[pages.length - 1] += block;
  }
  return pages;
}

/** Paragraphs are separated by blank lines; single line breaks are kept. */
function plainTextBlocks(text) {
  return text
    .split(/\n\s*\n/)
    .map(part => part.trim())
    .filter(Boolean)
    .map(part => `<p>${escapeHtml(part).replace(/\n/g, '<br>')}</p>`);
}

/**
 * A small Markdown subset that covers how most books and notes are written:
 * headings, paragraphs, block quotes, fenced code, rules, list lines, and
 * inline code, bold, italic and links (shown as their text).
 */
function markdownBlocks(text) {
  const lines = text.split('\n');
  const blocks = [];
  let paragraph = [];
  let quote = [];

  const flush = () => {
    if (paragraph.length) blocks.push(`<p>${paragraph.map(markdownLine).join('<br>')}</p>`);
    if (quote.length) blocks.push(`<blockquote>${quote.map(markdownLine).join('<br>')}</blockquote>`);
    paragraph = [];
    quote = [];
  };

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];

    const fence = line.match(/^\s*(`{3,}|~{3,})/);
    if (fence) {
      flush();
      const code = [];
      while (++index < lines.length && !lines[index].trimStart().startsWith(fence[1])) {
        code.push(lines[index]);
      }
      blocks.push(`<pre>${escapeHtml(code.join('\n'))}</pre>`);
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/);
    if (heading) {
      flush();
      const level = Math.min(heading[1].length, 3);
      blocks.push(`<h${level}>${inlineMarkdown(escapeHtml(heading[2]))}</h${level}>`);
      continue;
    }

    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flush();
      blocks.push('<hr>');
      continue;
    }

    const quoted = line.match(/^\s*>\s?(.*)$/);
    if (quoted) {
      if (paragraph.length) flush();
      quote.push(quoted[1]);
      continue;
    }

    if (!line.trim()) {
      flush();
      continue;
    }

    if (quote.length) flush();
    paragraph.push(line);
  }
  flush();
  return blocks;
}

/** One line of a paragraph: list markers become bullets, then inline formatting. */
function markdownLine(line) {
  const bulleted = line.trim().replace(/^[-*+]\s+/, '• ');
  return inlineMarkdown(escapeHtml(bulleted));
}

/** Inline formatting on already-escaped text. Code spans are left untouched. */
export function inlineMarkdown(escaped) {
  return escaped
    .split(/(`[^`]+`)/)
    .map((part, index) => (index % 2 ? `<code>${part.slice(1, -1)}</code>` : emphasis(part)))
    .join('');
}

function emphasis(text) {
  return text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^\w*])\*(?=\S)(.+?)(?<=\S)\*(?![\w*])/g, '$1<em>$2</em>');
}
