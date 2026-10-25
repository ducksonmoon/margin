# Margin

A desktop-focused book reader that gives the page most of the window. Double-click a word for Persian translation without leaving the book, including in focus mode.

## Run locally

Requires Node.js 22 or newer and a current desktop browser.

```sh
npm ci
npm run build
npm start
```

Open <http://127.0.0.1:4318>. The checked-in `dist/` directory can also be served immediately with `npm start`.

## Read

- Open the library menu to add a PDF, EPUB, text, or Markdown file.
- Double-click a word to translate it. Select a passage to highlight or translate it.
- Use Highlight and Translate on the same selection, in either order. Highlighting keeps the translation open; it also works while translation is loading or unavailable. Click Highlighted again to remove the highlight.
- Save translations to your vocabulary, or add thoughts to highlights in Notebook.
- Use the arrow keys to change pages and A− / A＋ to adjust size.
- Press F for focus mode. Escape closes the translation or drawer first, then leaves focus mode.
- Export the current book's notebook as Markdown.

The library and notebook are temporary drawers. Translation appears near the selected word and never exits focus mode or changes the reader's scroll position.

## Storage and translation

Books, reading position, highlights, and vocabulary stay in IndexedDB in the current browser. Clearing site data removes them. Local and hosted versions have separate storage. Export notebooks for backup; annotations do not modify the original PDF.

Only selected text is sent to MyMemory when translating. Translation needs internet access and is subject to the provider's daily limits. Technical meanings may need interpretation.

PDF layout, diagrams, and code are preserved with Mozilla PDF.js. Scanned PDFs require OCR elsewhere before selecting text. Password-protected PDFs are not supported. EPUB import is text-only; images and complex layouts are omitted. Markdown is displayed as plain text.

## Development

`app.js` contains reader behavior, `reader.css` the reading layout, and `reader.html` the application shell. `build.cjs` bundles the application and copies PDF resources into `dist/`. `serve.cjs` serves it on loopback only. Run `npm run check` for syntax validation and rebuild after edits.

`.openai/hosting.json` identifies the existing private Sites deployment. A GitHub push does not automatically publish changes to that deployment.

## Verification

The current version was checked in the browser for PDF import, persistent highlights and page position, Persian translation inside focus mode, closing translation without a scroll jump, library and notebook drawers, and PDF fitting in an 800-pixel-wide desktop window. The selection flow was also checked for highlight then translate without reselection, translation then highlight without closing the popup, and highlighting while translation cannot run. Automated checks currently cover source syntax and build completion.

## Dependencies

PDF rendering uses Mozilla PDF.js (Apache 2.0). EPUB unpacking uses fflate (MIT). The PDF.js license is included in `dist/PDFJS-LICENSE.txt`; the text layer stylesheet retains its upstream notice.
