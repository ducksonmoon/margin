import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { inlineMarkdown, paginate, textToPages } from '../src/import/text.js';

describe('plain text', () => {
  test('blank lines separate paragraphs and single line breaks are kept', () => {
    const [page] = textToPages('First line\nsecond line\n\nNext paragraph');
    assert.equal(page, '<p>First line<br>second line</p><p>Next paragraph</p>');
  });

  test('Windows line endings behave like Unix ones', () => {
    assert.deepEqual(textToPages('One\r\ntwo\r\n\r\nThree'), textToPages('One\ntwo\n\nThree'));
  });

  test('markup in the file is escaped', () => {
    const [page] = textToPages('<script>alert("hi")</script> & more');
    assert.equal(page, '<p>&lt;script&gt;alert(&quot;hi&quot;)&lt;/script&gt; &amp; more</p>');
  });

  test('empty paragraphs are dropped', () => {
    assert.deepEqual(textToPages('\n\n\nOnly\n\n\n\n'), ['<p>Only</p>']);
  });

  test('a file without text is rejected', () => {
    assert.throws(() => textToPages('  \n\n \n'), /no readable text/);
  });

  test('long text is split into several pages without losing any', () => {
    const paragraphs = Array.from({ length: 60 }, (_, index) => `Paragraph ${index} ${'word '.repeat(40)}`);
    const pages = textToPages(paragraphs.join('\n\n'));
    assert.ok(pages.length > 1);
    assert.equal(pages.join('').match(/<p>/g).length, 60);
  });
});

describe('paginate', () => {
  test('a page takes blocks until it passes the page length', () => {
    const block = 'x'.repeat(3000);
    assert.deepEqual(paginate([block, block, block]), [block + block, block]);
  });
});

describe('markdown', () => {
  const render = text => textToPages(text, { markdown: true }).join('');

  test('headings, with deeper levels shown as h3', () => {
    assert.equal(render('# Title\n## Part\n#### Detail ##'), '<h1>Title</h1><h2>Part</h2><h3>Detail</h3>');
  });

  test('fenced code keeps blank lines and is escaped', () => {
    assert.equal(render('```js\nconst a = 1 < 2;\n\nrun();\n```\nAfter'), '<pre>const a = 1 &lt; 2;\n\nrun();</pre><p>After</p>');
  });

  test('block quotes and paragraphs are separate blocks', () => {
    assert.equal(render('Intro\n> quoted\n> more\nOutro'), '<p>Intro</p><blockquote>quoted<br>more</blockquote><p>Outro</p>');
  });

  test('list items become bullet lines', () => {
    assert.equal(render('- one\n* two\n+ three'), '<p>• one<br>• two<br>• three</p>');
  });

  test('horizontal rules', () => {
    assert.equal(render('Before\n\n---\n\nAfter'), '<p>Before</p><hr><p>After</p>');
  });
});

describe('inline markdown', () => {
  test('bold, italic and code', () => {
    assert.equal(inlineMarkdown('a **b** *c* `d`'), 'a <strong>b</strong> <em>c</em> <code>d</code>');
  });

  test('formatting inside code spans is left alone', () => {
    assert.equal(inlineMarkdown('`**not bold**`'), '<code>**not bold**</code>');
  });

  test('links and images show their text', () => {
    assert.equal(inlineMarkdown('see [the docs](https://example.com) ![logo](a.png)'), 'see the docs logo');
  });

  test('lone asterisks are not emphasis', () => {
    assert.equal(inlineMarkdown('2 * 3 * 4 and snake_case_name'), '2 * 3 * 4 and snake_case_name');
  });
});
