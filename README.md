# Margin

A desktop-focused book reader that gives the page most of the window. Double-click a word for a Persian translation without leaving the book, even in focus mode.

## Run locally

Requires Node.js 22 or newer and a current desktop browser.

```sh
npm ci
npm run build
npm start
```

Open <http://127.0.0.1:4318>. The checked-in `dist/` folder can also be served straight away with `npm start`. Set `PORT` or `HOST` to serve elsewhere.

## GitHub Pages

`.github/workflows/pages.yml` tests every pull request. On `main` it also publishes `dist/` to <https://ducksonmoon.github.io/margin/>. To turn it on once, go to **Settings → Pages → Build and deployment** and set **Source** to **GitHub Actions**.

- A Pages site is public, even when the repository is private. Private repositories need a paid GitHub plan to use Pages. Only the built app is published, not the source.
- Every project site under `ducksonmoon.github.io` shares one browser origin, and with it one IndexedDB and localStorage. The library's names start with `margin` so other sites don't collide with it. Any script on those sites could still read it.
- The app loads its files with relative paths, so it works from a subfolder like `/margin/` as well as from a domain root.

## Read

- Open the library (☰) to add a PDF, EPUB, text, or Markdown file, or to remove a book.
- Double-click a word to translate it. Select a passage to highlight or translate it.
- Highlight and Translate work on the same selection, in either order. Highlighting keeps the translation open, and also works while a translation is loading or unavailable. Click Highlighted again to remove the highlight.
- Save translations to your vocabulary, and add your thoughts to highlights in the Notebook.
- Use the arrow keys to turn pages, and A− / A＋ to change the size. Each book remembers its size.
- Press F for focus mode. Escape closes the translation or a drawer first, then leaves focus mode.
- Export the current book's notebook as Markdown.

The library and notebook are temporary drawers. The translation appears next to the selected word. It never leaves focus mode or moves the page.

## Storage and translation

Books, reading positions, highlights, and vocabulary stay in this browser's IndexedDB. Clearing site data deletes them. Local and hosted versions keep separate libraries. Export notebooks to back them up. Annotations never modify the original file.

Only the selected text is sent to MyMemory for translation. Translation needs internet access and is subject to the provider's daily limits. Technical terms may need interpretation.

PDF layout, diagrams, and code are preserved by Mozilla PDF.js. Scanned PDFs need OCR elsewhere before their text can be selected. Password-protected PDFs are not supported. EPUBs are imported as text: images and complex layouts are left out. Markdown shows headings, quotes, code blocks, lists, bold, and italics. Links show as plain text.

## Development

| Command | What it does |
| --- | --- |
| `npm run build` | Bundles `src/` into `dist/` and copies the PDF.js resources |
| `npm start` | Serves `dist/` on loopback |
| `npm run dev` | Builds, then serves |
| `npm test` | Runs the unit tests in `test/` |
| `npm run check` | Bundles in memory, checks syntax, and runs the tests |

Rebuild after editing and commit `dist/` with the source. The hosted site serves `dist/` as it is.

### Source map

| File | Responsibility |
| --- | --- |
| `src/main.js` | Startup, header controls, keyboard shortcuts, focus mode, theme |
| `src/reader.js` | Opening books, rendering pages, navigation, zoom, scroll positions |
| `src/pdf.js` | PDF.js setup, loading, and drawing a page with its text layer |
| `src/highlights.js` | Converting between selections and stored text offsets, painting highlights |
| `src/selection.js` | The Highlight / Translate toolbar and toggling highlights |
| `src/translation-popup.js` | The translation popup and saving words |
| `src/translator.js` | The MyMemory client |
| `src/library.js` | The library drawer, importing and removing books |
| `src/notebook.js` | The notebook drawer |
| `src/notebook-markdown.js` | Notebook export to Markdown |
| `src/import/` | Turning PDF, EPUB, text, and Markdown files into books |
| `src/storage.js` | IndexedDB and preferences |
| `src/state.js` | Shared state, saving, and annotation change events |
| `src/sample-book.js` | The starter book |
| `src/index.html`, `src/styles/` | The application shell and styles |

### Storage format

The `margin-library` database (version 2) has two stores. `books` holds small records: title, page, scroll positions, zoom, highlights, and words. `files` holds each book's content, keyed by book id: the original file for PDFs, or rendered HTML pages for other formats. Version 1 kept content inside the records. Opening the app upgrades an existing library in place.

Highlights are stored as character offsets into a page's text. Changing how an existing book renders, including the text of the sample book, would shift its highlights. New import rules only affect books imported afterwards.

`.openai/hosting.json` identifies the existing private Sites deployment. Pushing to GitHub does not publish changes to that deployment; only the GitHub Pages copy updates on its own.

## Verification

Unit tests cover text and Markdown import, notebook export, and the local server's path handling. This version was also checked end to end in Chromium:

- Upgrading a version-1 library made by the previous build. Books, highlights, page and scroll positions were all kept.
- PDF, EPUB, text, and Markdown import, and removing books.
- Persistent zoom, keyboard navigation, focus mode, the night theme, and notebook export.
- Highlight then translate without reselecting, and translate then highlight without closing the popup.
- Highlighting while translation is unavailable.

## Dependencies

PDF rendering uses Mozilla PDF.js (Apache 2.0). EPUB unpacking uses fflate (MIT). The PDF.js license is included in `dist/PDFJS-LICENSE.txt`, and the text layer stylesheet keeps its upstream notice.
