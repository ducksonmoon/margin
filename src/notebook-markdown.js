/** Exports a book's highlights, thoughts and saved words as Markdown. */

/** Orders highlights and words as they appear in the book. */
export function byReadingOrder(a, b) {
  return a.page - b.page || (a.start ?? 0) - (b.start ?? 0);
}

export function notebookToMarkdown(book) {
  const highlights = [...book.notes].sort(byReadingOrder).map(note => {
    const quote = note.text.split('\n').map(line => `> ${line}`).join('\n');
    return [quote, `Page ${note.page}`, note.note?.trim()].filter(Boolean).join('\n\n');
  });
  const words = [...book.words].sort(byReadingOrder)
    .map(word => `- **${word.text}**: ${word.meaning} (page ${word.page})`);

  return [
    `# ${book.title}`,
    '## Highlights',
    highlights.join('\n\n---\n\n') || '_No highlights yet._',
    '## Saved words',
    words.join('\n') || '_No saved words yet._',
  ].join('\n\n') + '\n';
}

/** A file name from the book's title, in any script: "My Book" → "my-book-notebook.md". */
export function notebookFilename(title) {
  const slug = title
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return `${slug || 'margin'}-notebook.md`;
}
