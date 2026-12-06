import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { notebookFilename, notebookToMarkdown } from '../src/notebook-markdown.js';

describe('notebookToMarkdown', () => {
  test('lists highlights and words in reading order', () => {
    const markdown = notebookToMarkdown({
      title: 'A Book',
      notes: [
        { text: 'Later', page: 3, start: 0, note: '' },
        { text: 'Second', page: 1, start: 40, note: 'My thought' },
        { text: 'First', page: 1, start: 5 },
      ],
      words: [
        { text: 'zeta', meaning: 'Z', page: 9 },
        { text: 'alpha', meaning: 'A', page: 2 },
      ],
    });

    assert.equal(markdown, [
      '# A Book',
      '## Highlights',
      '> First\n\nPage 1\n\n---\n\n> Second\n\nPage 1\n\nMy thought\n\n---\n\n> Later\n\nPage 3',
      '## Saved words',
      '- **alpha**: A (page 2)\n- **zeta**: Z (page 9)',
    ].join('\n\n') + '\n');
  });

  test('every line of a multi-line highlight stays inside the quote', () => {
    const markdown = notebookToMarkdown({ title: 'T', notes: [{ text: 'one\ntwo', page: 1, start: 0 }], words: [] });
    assert.match(markdown, /> one\n> two/);
  });

  test('empty sections say so', () => {
    const markdown = notebookToMarkdown({ title: 'T', notes: [], words: [] });
    assert.match(markdown, /_No highlights yet._/);
    assert.match(markdown, /_No saved words yet._/);
  });
});

describe('notebookFilename', () => {
  test('slugs the title', () => {
    assert.equal(notebookFilename('The Craft of Readable Code!'), 'the-craft-of-readable-code-notebook.md');
  });

  test('keeps letters from any script', () => {
    assert.equal(notebookFilename('کتاب خوب'), 'کتاب-خوب-notebook.md');
  });

  test('falls back when the title has no letters', () => {
    assert.equal(notebookFilename('***'), 'margin-notebook.md');
  });
});
