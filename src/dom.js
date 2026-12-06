/** Small DOM helpers shared by every module. */

/** Shorthand for `document.getElementById`. */
export const $ = id => document.getElementById(id);

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Makes text safe to place inside HTML markup or a quoted attribute. */
export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => HTML_ESCAPES[character]);
}

/** True when keyboard input belongs to a form field rather than the reader. */
export function isTypingTarget(element) {
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(element?.tagName);
}

const TOAST_DURATION_MS = 4500;
let toastTimer;

/** Shows a short status message at the bottom of the window. */
export function toast(message) {
  const element = $('toast');
  element.textContent = message;
  element.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => element.classList.remove('visible'), TOAST_DURATION_MS);
}

/** Saves a Blob as a file through the browser's download flow. */
export function downloadFile(filename, blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  // Long enough for the browser to take hold of a large file.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Saves `text` as a file through the browser's download flow. */
export function downloadText(filename, text, type = 'text/markdown;charset=utf-8') {
  downloadFile(filename, new Blob([text], { type }));
}
