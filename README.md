# Margin

A desktop-focused book reader that gives the page most of the window. Double-click a word for a Persian translation without leaving the book, even in focus mode. Translation can run privately on your device. Margin also takes dictation: talk, in English or Persian, and it writes the words down as you say them, on your device.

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
- Every library starts with two illustrated classics: *Alice's Adventures in Wonderland* and *Pride and Prejudice*. See [Starter books](#starter-books).
- Double-click a word to translate it. Select a passage to highlight or translate it.
- On a phone, press and hold a word and drag the handles to cover the passage. The toolbar docks at the bottom of the page, or at the top when the passage is down there, so the phone's own Copy menu, which sits beside the selection, never covers it. Translate clears the phone's selection, closing that menu, and marks the passage while the translation is open.
- Highlight and Translate work on the same selection, in either order. Highlighting keeps the translation open, and also works while a translation is loading or unavailable. Click Highlighted again to remove the highlight.
- Save translations to your vocabulary, and add your thoughts to highlights in the Notebook.
- Use the arrow keys to turn pages, and A− / A＋ to change the size. Each book remembers its size.
- Press Listen (or L) to have the book read aloud. See [Read aloud](#read-aloud).
- Press F for focus mode. Escape closes the translation or a drawer first, then leaves focus mode.
- Export the current book's notebook as Markdown.
- Back up the whole library to one file from the library, and restore it in any browser. See [Backups](#backups).
- After one visit Margin opens and reads without a connection, and it can be installed as an app. See [Offline and installing](#offline-and-installing).

The library and notebook are temporary drawers. The translation appears next to the selected word. It never leaves focus mode or moves the page.

## Storage and formats

Books, reading positions, highlights, and vocabulary stay in this browser's IndexedDB. Clearing site data deletes them, so keep a [backup](#backups). Local and hosted versions keep separate libraries. Annotations never modify the original file.

PDF layout, diagrams, and code are preserved by Mozilla PDF.js. Margin uses its legacy build, which brings its own copies of JavaScript that browsers added recently: the modern build needs Safari 26.2 (December 2025), and in any older Safari every PDF page failed to draw ("Page rendering failed"). With it, PDFs need Safari 17.4 or later (iOS and iPadOS 17.4), for the one recent method it does not bring, `Promise.withResolvers`. Scanned PDFs need OCR elsewhere before their text can be selected. Password-protected PDFs are not supported. Markdown shows headings, quotes, code blocks, lists, bold, and italics. Links show as plain text.

EPUBs keep their images, cover, headings, emphasis, lists, tables, figures, and links. The table of contents, footnote references, and back links jump to the right page and place. Each chapter is a page; very long chapter files are split before a heading so page turns stay meaningful. Web links open in a new tab. Pages use Margin's typography, themes, and text size, not the publisher's stylesheet. Scripts, forms, embedded media, fonts, and remote images are left out, so a book never loads anything from the network. DRM-protected EPUBs are not supported.

Books in Persian, Arabic, Hebrew, Urdu, and other right-to-left scripts read right to left. The direction comes from the book's text, so text and Markdown files need nothing declared. When the text is evenly mixed, an EPUB's declared direction and language decide. A paragraph that runs the other way, like an English quotation in a Persian book, gets its own direction. PDFs keep the layout PDF.js gives them.

Many Persian and Arabic PDFs, from older Word exports, pdfFactory, or Chrome's printing, draw each line from left to right, a word or a letter at a time, so their text comes out backwards, often in joined letter shapes (Unicode's presentation forms) and with spaces missing. Margin puts each right-to-left line of a PDF in reading order before the page's text is shown: its words from right to left, numbers and English words in their own order, spaces where words stand apart, brackets the right way round, and plain letters instead of joined shapes. Selection, highlights, translation, and read aloud all use that text, and nothing moves on the page. On a Persian page a line is taken as right to left if it has any Persian in it; elsewhere, if most of its letters are. Some things the PDF does not say: a number drawn right of an English word, as in "Windows 10", reads as the number first, as in "10 MB", and Chrome's printing leaves out zero-width non-joiners ("جملههای"). A line that already reads right, as in any English PDF, is left exactly as it was, but highlights made before version 0.9.3 on a line that was backwards may now be off, since the line's text changed.

EPUBs imported before version 0.4 were saved as text only, and the original file was not kept. To see their images, import the file again. The new copy starts without the old copy's highlights.

## Translation

English and Persian translate on your device, in either direction. The first translation offers a one-time download of 15 MB; after that the text you select never leaves your device, and translation works offline. Margin runs Bergamot, the engine Firefox translates pages with, as WebAssembly in the browser, with Mozilla's Firefox Translations models.

- The choice is kept. **Language & service** in the popup switches between **On this device · private** and **MyMemory · online** at any time.
- Other pairs (German, French, Arabic, Spanish) have no model of the kind Margin's engine can load yet, so MyMemory translates them. If you chose the device, Margin asks before sending text online.
- With MyMemory, only the selected text is sent. It needs internet access and is subject to the provider's daily limits.
- Each direction (English → Persian, Persian → English) is its own download, kept in the browser's cache. Translation on the device needs a recent browser: Chrome or Edge 80, Safari 16.4, or Firefox 113.
- Technical terms may need interpretation, from either service.

## Backups

Browsers can clear a site's data: when you clear browsing data, when the device runs low on space, and in Safari after seven days without a visit unless Margin is on the Home Screen. Keep a backup of anything you would mind losing.

- **Back up library**, in the library, saves everything to one file, `margin-library-<date>.zip`: every book you added, with its highlights, thoughts, saved words, place, and text size. Keep it somewhere safe, such as a cloud drive.
- **Restore** adds a backup to the library, in any browser on any device. It never removes or overwrites anything. Books the library lacks are added. Books it already has gain the highlights and words they lack, and the backup's place if it is further on. Restoring the same file twice adds nothing.
- The sample book and the starter books come with Margin. A backup keeps their highlights and places but not the books themselves; a restored starter book downloads again when it is opened.
- The zip is easy to look through. PDFs are in it as the files you added, and `margin-library.json` lists every book with its notes.
- A backup is checked before anything is stored. Unusable records are skipped, and pages may hold only what Margin's importers write, so a file from someone else cannot run scripts or load anything from the network.
- Once there is something worth keeping (a book added, a highlight, a saved word), Margin asks the browser to keep the library even when space runs low. Chrome and Safari decide on their own; Firefox asks you. The library says whether the browser agreed, about how much space Margin uses, and when you last backed up.

## Offline and installing

After the first visit Margin opens and works without a connection: reading, importing, highlighting, notes, backups, translating on the device, reading aloud, and dictation, each once its model is downloaded. Translation with MyMemory needs the internet.

- The app itself, about 2.5 MB, is saved on the first visit, after the first page is up. Larger parts are saved the first time they are used: PDF.js's fonts and character maps, the natural-voice, dictation and translation engines, and the starter books.
- A new version downloads in the background, fetching only the files that changed. "A new version of Margin is ready" then offers to reload; the open page keeps its version until then. Nothing is lost by reloading, since everything is saved as it changes.
- Chrome, Edge, and Android offer **Install Margin as an app** in the library when the browser allows it. On iPhone and iPad, tap Share, then Add to Home Screen. Installed, Margin opens in its own window, and Safari no longer clears its data after seven days without a visit.
- The service worker (`dist/sw.js`) is written by the build, listing every file with a hash of its content. It only answers requests for Margin's own files and leaves MyMemory, voice, dictation and translation model downloads, and their caches alone.
- The service worker also makes the page cross-origin isolated, which lets the natural voices use several cores. GitHub Pages cannot send the headers for that (`Cross-Origin-Opener-Policy` and `Cross-Origin-Embedder-Policy`), so the service worker adds them to every file it answers with. The first visit, which the service worker does not answer yet, is not isolated, and neither is a hard reload, which skips the service worker. Margin loads nothing from other sites but what it asks for with CORS (MyMemory and the model downloads), which isolation allows.

## Read aloud

Listen reads the open book aloud, sentence by sentence, with the device's own voices or with natural voices that run in the browser.

- The sentence being spoken is highlighted, and the page scrolls to keep it in view, except while you are selecting or translating, so the page doesn't move under your finger. At the end of a page it turns the page and keeps going. Your place is saved as it goes.
- While it reads, the screen stays on, where the browser allows it: a locked phone suspends the page, which would stop reading after the sentence being spoken.
- It starts at the top of what is on screen. Select a passage and choose ▷ Listen to start there instead.
- The player pauses and resumes (also with L), skips back or forward a sentence, and sets the speed and voice. Speed and voice are remembered.
- It picks the most natural voice the device has for the book's language. That is a neural "Natural" voice in Edge, a Google voice in Chrome, or a Premium, Enhanced, or Siri voice on Apple devices. Download those in the system's speech settings for the best result.
- Where the device's voices sound robotic or it has none for the book's language (Linux browsers often have none, and most devices have no Persian voice), choose a natural voice under Voice. See [Natural voices](#natural-voices).
- Abbreviations such as "Mr." and initials do not break a sentence, footnote numbers are skipped, and long sentences are split at a comma so network voices do not cut out.
- The book's language comes from EPUB metadata, or from the text's script for other files (Persian, Arabic, Urdu, or Hebrew, else English). An EPUB whose text is clearly in another script than its metadata says, such as a Persian book labelled English, is read in the language of its text.

Speech costs nothing. Natural voices make their audio in the browser, so the text never leaves it. Edge and Chrome may send the text to Microsoft's or Google's speech service for their online voices.

### Natural voices

Natural voices are [Piper](https://github.com/OHF-Voice/piper1-gpl) voice models, run in the browser with ONNX Runtime (WebAssembly) in a worker. They sound much better than robotic system voices, though a step below the best neural voices in Edge and on Apple devices. On an ordinary CPU, with no GPU, they make speech about five times faster than it is spoken on one core, and about sixteen times faster on four.

| Voice | Language | License of the recordings |
| --- | --- | --- |
| Kristin | English (US) | Public domain (LibriVox) |
| Norman | English (US) | Public domain (LibriVox) |
| Cori | English (UK) | CC BY 4.0: Cori Samuel, Hi-Fi TTS dataset by NVIDIA |
| Amir | Persian | CC0 |
| Ganji | Persian | CC0 |

- Each voice is about 64 MB. The menu shows the size until it is downloaded. Choosing a voice downloads it, with its progress above the player, and the browser keeps it for later visits.
- The first time a natural voice is used, the browser also loads Margin's speech engine from the site (about 17 MB, mostly ONNX Runtime).
- The model runs on every core up to four, from the second visit on, once the service worker has made the page cross-origin isolated (see [Offline and installing](#offline-and-installing)); the first visit reads on one. On four cores, a sentence takes 0.19 of its spoken length to make on one thread, 0.10 on two, 0.075 on three, and 0.06 on four. That is roughly how long "Preparing…" shows when reading starts or jumps.
- Safari: other sites report that Safari takes isolation from a service worker too (it needs `require-corp`, which Margin uses). But Safari can fail to start module workers whose scripts load at the same moment through such a service worker ([WebKit bug 322883](https://bugs.webkit.org/show_bug.cgi?id=322883)), and ONNX Runtime starts its threads exactly that way, then waits for them forever. So Margin starts the threads one after another, each from its own URL, a few milliseconds apart.
- If a thread fails to start, or has not answered after 15 seconds, the engine starts again on one thread and reads; so does an engine that fails to start on several threads for any other reason, such as memory on older iPhones. Where the page is isolated but the browser offers no `SharedArrayBuffer`, the engine uses one thread from the start.
- Tested in Chromium and in WebKit (WebKitGTK 2.52, the engine Safari is built on, with `SharedArrayBuffer` switched on, as Safari has it in isolated pages): four threads in both, and in WebKit a thread whose script fails gives up in about a second and one that never comes in 15 seconds. Safari itself, on a Mac or an iPhone, was not available to test.
- Voices download from Piper's repository on Hugging Face, pinned to one revision. Only voices whose recordings allow any use, commercial included, are offered: several popular Piper voices are licensed for non-commercial use only.
- Without a choice, a natural-sounding device voice reads first, then a downloaded natural voice, then any device voice. A natural voice is never downloaded without being chosen. The choice is remembered for each language.
- The text is prepared for the voice: "Mr." and initials do not end a sentence, "Chapter IV" is read as "Chapter 4", and "vs." and "No. 5" are said in words.
- Persian is prepared too. eSpeak read the thousands separator and the decimal sign as "comma" (۱۲٬۵۰۰ was "twelve comma five hundred", ۲٫۵ "two comma five"); they are now said as a reader says them, with ۲٫۵ as "do momayyez panj". Years and other numbers from ۱۰۰۰ to ۱۹۹۹ are read "hezâr-o sisad-o…", not "yek hezâr…". Numbers such as ۲۰۲۴ or ۱۲۰۰۵ lose an "o" eSpeak said twice. ه.ش., ه.ق. and ق.م. are said in words. Initials such as «ج. ک. رولینگ» do not end a sentence, and long sentences are broken at «،» and «؛». eSpeak already read Persian and Arabic-Indic digits, the Arabic forms of ی and ک, the zero-width non-joiner, «؟», «٪» and the quotation marks « » correctly.
- Limits in Persian: the script leaves out short vowels, and eSpeak reads word by word from a dictionary and rules, with no sense of the sentence. So it never says the ezafe (the "-e" of «کتابِ من») and guesses some words that are spelled alike wrong: «می‌روی» is read "miruye", not "miravi". A speech recognizer (Whisper large-v3-turbo) wrote down Ganji's sentences almost word for word, but missed more of Amir's, so Ganji is the clearer Persian voice.
- With a natural voice, the book shows on the lock screen and headphone controls, and pausing there pauses reading.
- The next sentences are made while one is spoken, and near the end of a page the next page's first sentences are made too, so a page turn does not wait. PDF pages are drawn only when shown, so their first sentence is made then. Skipping or pausing drops the sentences no longer needed, and the one being made is kept.
- Long reads keep going. eSpeak, which turns text into phonemes, leaks memory on every sentence; it used to stop reading after about 70 to 95 sentences, or crash the page. A fresh eSpeak now takes over every 20 sentences, in about 20 ms. If the engine still fails, it is restarted and the sentence made again, and a sentence whose audio will not play is skipped.
- The engine holds a few hundred MB while it runs. Two minutes after the player is closed it is let go, giving that memory back, and the voice loads again from the browser when next used. A voice still downloading is never cut off.

## Dictate

Dictate turns speech into text, in English or Persian, on any device with a microphone: phones, tablets and computers. It is a tool of its own, not tied to the open book. Tap the microphone in the header, then **Start talking**, and the words appear as you say them. Correct them if needed, then copy or share the text.

- Speech recognition runs on your device, with [TinyASR](https://github.com/dkaraush/tinyasr), Telegram's on-device speech recognition, as WebAssembly in a worker. Nothing you say leaves the device, and once it is downloaded, dictation works offline.
- The first time, Dictate offers a one-time download of 32 MB: TinyASR's English and Persian model (30 MB) and Silero's voice activity detector (2 MB), which tells speech from silence. They come from TinyASR's repository on Hugging Face, pinned to one revision, are checked against their SHA-256 hashes, and are kept in the browser's cache. The engine itself (0.9 MB) is part of Margin.
- Choose **English** or **فارسی** above the button; the choice is remembered, and a browser set to Persian starts with Persian. Changing the language while you talk goes on in the new one, after the words already written.
- The words go where the caret is (in place of a selection), spaced from the text around them. While listening, the text box waits; when you stop, edit it as you like. The text stays in this browser until you clear it, and **Clear** asks for a second tap.
- TinyASR writes punctuation and capitals, and Persian numbers in Persian digits («در سال ۱۳۵۷…»). The text box follows the text's direction, so Persian runs right to left.
- **Copy** puts the text on the clipboard. **Share**, where the device can, hands it to another app.
- The microphone is on only while listening, and the header's microphone turns red meanwhile. Closing the drawer or leaving the page turns it off. The screen stays on while listening, where the browser allows it, since a locked phone stops the microphone. Reading aloud pauses when dictation starts, so the microphone does not hear it.
- The browser asks once for the microphone. If it was refused, Margin says how to allow it; it also says when there is no microphone or another app holds it. Dictation needs a secure page (https or localhost) and a recent browser: Chrome or Edge 80, Safari 16.4, or Firefox 114.
- Speed: on one core of the 4-core server processor the tests ran on, recognition at speaking pace kept the core 40–55% busy. On phones and on computers with four cores or fewer, Margin turns on TinyASR's low-CPU mode: the words in the middle of a sentence are updated less often and more simply, and each sentence is still written down in full once it ends, as well as without it. With the engine's clock slowed down to imitate a device four times slower, the words still came, at most two seconds behind the speech, and word for word in the end. TinyASR finishes a sentence in the pause after it, so Stop after a pause is quick; Stop in the middle of a sentence waits for that sentence, a few seconds on a slow phone.
- Limits: one language at a time, English or Persian. It writes what it hears, so names and rare words can come out wrong, and a noisy room makes it hear less. It runs on one core: TinyASR also has a multi-core build, which Margin does not use yet.

## Starter books

`src/books/` holds two illustrated Project Gutenberg EPUBs, public domain in the USA, with a 90 × 126 cover thumbnail each. The build copies them to `dist/books/`.

| Book | Gutenberg | Pages | Size |
| --- | --- | --- | --- |
| *Alice's Adventures in Wonderland*, Lewis Carroll | [#11](https://www.gutenberg.org/ebooks/11) | 15 | 0.2 MB |
| *Pride and Prejudice*, Jane Austen, illustrated by Hugh Thomson | [#1342](https://www.gutenberg.org/ebooks/1342) | 78 | 25 MB |

- Their records are added to the library at startup. The EPUB is downloaded and imported only the first time a book is opened, so a first visit stays light. After that it lives in IndexedDB like a book the reader added.
- A starter book the reader removes is not added back. Existing libraries gain the starter books on their next visit.
- The files are unmodified and keep the Project Gutenberg license inside. `src/starter-books.js` lists each book's title, author, and page count, which show before the first download. `test/starter-books.test.js` checks them against the files.

## Development

| Command | What it does |
| --- | --- |
| `npm run build` | Bundles `src/` into `dist/`, copies the PDF.js resources, builds the natural voices' engine into `dist/voice/`, puts the translation engine and models into `dist/translate/`, and dictation's worker and TinyASR's engine into `dist/dictate/` |
| `npm start` | Serves `dist/` on loopback |
| `npm run dev` | Builds, then serves |
| `npm test` | Runs the unit tests in `test/` |
| `npm run test:browser` | Runs the browser tests in `e2e/` against `dist/`, in Chromium |
| `npm run test:voices` | Runs the natural-voice browser tests, which download the real voice models once |
| `npm run check` | Bundles in memory, checks syntax, and runs the unit tests |

The browser tests need Chromium for Playwright once: `npx playwright install chromium`. They make their own fixture files, and take the original build from git to test upgrading a library it made. Downloaded voice and dictation models are kept in `node_modules/.cache/margin-e2e/`.

Rebuild after editing and commit `dist/` with the source. The hosted site serves `dist/` as it is.

The translation models (`dist/translate/models/`, 31 MB) are not committed. The build downloads them from Mozilla's public bucket of Firefox Translations models, checks each file against the SHA-256 hashes in `src/translation-models.js`, and keeps them in `node_modules/.cache/` so they are downloaded once. The GitHub Pages site is the build's output, so it serves them. A copy of the committed `dist/` alone has no models to serve: there the download fails, and MyMemory still translates. The browser tests put them in place themselves. `node tools/translation-models.cjs` prints the list from Mozilla's registry. Mozilla's own download address for Firefox refuses other browsers, which is why the site serves the files.

TinyASR's engine (`dist/dictate/tinyasr-relaxed.wasm` and `tinyasr.wasm`, 0.9 MB each) is committed. The build downloads it from the TinyASR project's repository at the commit `src/dictation-models.js` names, checks it against the hashes listed there, and keeps it in `node_modules/.cache/margin-tinyasr/`. The project builds it from its Rust source. Built here from the same commit with stable Rust, without one setting of the project's build that needs nightly Cargo, it came out 5 KB smaller and wrote the same text. Its model is not served by Margin: the reader's browser downloads it from Hugging Face.

### Source map

| File | Responsibility |
| --- | --- |
| `src/main.js` | Startup, header controls, keyboard shortcuts, focus mode, theme |
| `src/reader.js` | Opening books, rendering pages, navigation, zoom, scroll positions |
| `src/pdf.js` | PDF.js setup, loading, and drawing a page with its text layer |
| `src/pdf-text.js` | Putting right-to-left PDF lines drawn backwards in reading order, with spaces and plain letters |
| `src/highlights.js` | Converting between selections and stored text offsets, painting highlights |
| `src/selection.js` | The Highlight / Translate toolbar and toggling highlights |
| `src/translation-popup.js` | The translation popup: choosing the service, offering the model, and saving words |
| `src/translator.js` | The MyMemory client |
| `src/translation-models.js` | The translation models, where the build takes them from, and which pairs the device translates |
| `src/private-translator.js` | Translation on the device: downloading and checking models, and the Bergamot engine in a worker |
| `src/library.js` | The library drawer: importing, removing, backing up, and restoring books |
| `src/backup.js` | The backup file: writing it, checking it, and merging it into a library |
| `src/notebook.js` | The notebook drawer |
| `src/read-aloud.js` | Read aloud: the player, speaking with either kind of voice, page turns |
| `src/read-aloud-text.js` | Finding the sentences on a page, and ranking voices |
| `src/natural-voices.js` | The natural voices offered, where they download from, and choosing the voice that reads |
| `src/natural-speech.js` | The main thread's side of natural voices: the worker, downloads, recent sentences' audio |
| `src/voice-worker.js` | The natural voices' engine: eSpeak NG phonemes and the Piper model in ONNX Runtime, on up to four threads |
| `src/piper-phonemes.js` | Preparing text for eSpeak and numbering its phonemes as Piper does |
| `src/dictation.js` | The dictation drawer: the microphone, the download, the text, copying and sharing |
| `src/dictation-models.js` | TinyASR's engine and model, where they come from, and how its words become text |
| `src/dictation-worker.js` | Dictation's worker: TinyASR's engine, downloading and checking the model, recognizing |
| `src/microphone-worklet.js` | The microphone's sound as 16 kHz mono, in the audio thread |
| `src/licenses/` | Licenses of the speech, dictation and translation engines, copied into `dist/voice/`, `dist/dictate/` and `dist/translate/` |
| `src/notebook-markdown.js` | Notebook export to Markdown |
| `src/import/` | Turning PDF, EPUB, text, and Markdown files into books |
| `src/import/epub.js` | Unpacking an EPUB and rebuilding its chapters from an allowlist of elements |
| `src/import/cover.js` | The cover thumbnail shown in the library |
| `src/storage.js` | IndexedDB and preferences |
| `src/offline.js`, `src/sw.js` | Installing the app, offering updates, and the service worker that keeps it offline and cross-origin isolated |
| `src/manifest.webmanifest`, `src/icons/` | The app's manifest and icons (`node tools/make-icons.cjs` redraws them) |
| `src/state.js` | Shared state, saving, and annotation change events |
| `src/sample-book.js` | The sample book |
| `src/starter-books.js`, `src/books/` | The starter books and downloading them on first use |
| `src/index.html`, `src/styles/` | The application shell and styles |

### Storage format

The `margin-library` database (version 2) has two stores. `books` holds small records: title, page, scroll positions, zoom, highlights, and words. `files` holds each book's content, keyed by book id: the original file for PDFs, `{ pages, resources }` for EPUBs (HTML pages and their images as Blobs keyed by path), or an array of HTML pages for text and Markdown. EPUBs imported before version 0.4 are stored as a page array too. EPUB cover thumbnails are small JPEG data URLs in the book record. Version 1 kept content inside the records. Opening the app upgrades an existing library in place.

A backup is a zip. `margin-library.json` holds `{ format: "margin-library", version: 1, exportedAt, books }`, where each entry is a book record and, for books the reader added, where its content is in the zip: `books/<n>-<title>.pdf`, or `books/<n>-<title>/pages.json` with an EPUB's images in `images/`. Restoring checks each record field by field and runs every page through the EPUB importer's allowlist. Pages Margin wrote pass unchanged, character for character, so highlights stay in place.

Highlights are stored as character offsets into a page's text. Changing how an existing book renders, including the text of the sample book, would shift its highlights. New import rules only affect books imported afterwards.

`.openai/hosting.json` identifies the existing private Sites deployment. Pushing to GitHub does not publish changes to that deployment; only the GitHub Pages copy updates on its own.

## Verification

Unit tests cover EPUB, text, and Markdown import, the translation models (their list, which pairs the device translates, and the engine copied unmodified), library backups (every kind of book written and read back, other files refused, records and pages checked, merging into a library), finding sentences and choosing voices for read aloud, PDF text in reading order (lines from a real pdfFactory export: words drawn in pieces from left to right, joined shapes, missing spaces, mirrored brackets, numbers, dates, percent signs, and English words, while lines that already read right stay the same objects), notebook export, and the local server's path handling. For natural voices they cover the choice of voice, preparing text (Persian numbers and abbreviations checked against eSpeak's real phonemes too), phoneme ids (matched against piper-phonemize's own output), and trimming eSpeak's data (phonemes are unchanged). The EPUB tests run the importer against jsdom and check images, covers, links, footnotes, tables, and the removal of scripts and styles. For dictation they cover how TinyASR's words become text (joined words, words still open being replaced, final words), where dictated words go in the text, the language chosen, the engine files shipped being exactly the pinned ones, and the microphone's resampling: 48, 44.1, 16 and 8 kHz come out as 16 kHz in 40 ms pieces, a 440 Hz voice comes through whole, sound too high for 16 kHz is mostly kept out, and stereo is heard as one channel.

The browser tests in `e2e/` run in Chromium on every pull request, and the site is published only when they pass. They check:

- Upgrading a version-1 library made by the previous build. Books, highlights, page and scroll positions were all kept.
- PDF, EPUB, text, and Markdown import, and removing books.
- An illustrated EPUB: its cover in the library and on the first page, figures, inline images, a table, the table of contents, and footnote links in both directions. Highlights and scroll positions on pages with images survive a reload, and nothing is fetched from outside the app.
- A text-only EPUB imported by the previous build still opens, with its highlight.
- Read aloud, with a scripted speech engine: reading from the top of the view or from a selection, the most natural voice, pause and resume, speed and voice changes, the screen kept on only while reading (and again after the page is shown again), page turns, scrolling with the text, the end of the book, PDF text, and footnote numbers skipped. A Persian PDF that Chrome's printing draws a letter at a time, from left to right, shows its text in reading order, is read aloud in that order with the Persian voice, and a phrase in it can be selected; with the reordering turned off, these checks fail. With Chromium's real engine and no voices installed, the player asks for a natural voice; it fits a 340-pixel-wide phone screen.
- Natural voices, with the real voice models: choosing one downloads it with progress and then reads with it, highlighting each sentence as it plays; the next sentence is ready when one ends; pause and resume replay at once; a faster speed is spoken faster; after a reload the voice is remembered and loads from the browser without a second download; a downloaded natural voice beats a robotic device voice; a Persian book with no device voice asks for a natural voice and Amir reads it; a failed download says so and can be retried; each language keeps its own voice. The engine makes 200 sentences in a row with eSpeak never failing (it used to fail by about 100); skipping and pausing never make a sentence twice; the next page's first sentence is made before the page turns, so it plays with no "Preparing…"; a failed engine is replaced and reading goes on; a sentence that will not play is skipped; the engine is let go two minutes after the player closes, but not while its voice is still downloading, and listening again loads it from the browser. The first visit runs the engine on one thread; after a reload the page is cross-origin isolated and the engine runs on every core up to four (in the app too, and again after a failed engine is replaced), making the same sentences much faster and about as long. If a thread's script fails to load, or never comes, the engine starts again on one thread and reads.
- Phones, emulated in Chromium (iPhone 13, Pixel 7, and 360- and 320-pixel screens): a natural voice downloads and reads with no wait between sentences; text selected by a long press and its handles shows the toolbar, and Highlight and Translate work from it; wherever the selection is (under the header, mid-page, near the bottom, or with the player open), the toolbar stays at least 64 pixels from it, where the phone draws its menu and handles; Translate leaves no browser selection for that menu to cover the popup; while text is selected, read aloud reading on out of view does not scroll the page; every control is at least 44 pixels tall and on screen; form fields are 16 pixels, so iPhone Safari does not zoom in when one is tapped; and a tapped button does not stay lit. Real iPhone and Android audio was not tested here.
- Starter books: listed with covers on a first visit without downloading anything; downloaded once on first opening; reopened from storage with highlights; not added back after removal; a failed download can be retried; added to a library made by the original build.
- Backups: a library with a PDF, an illustrated EPUB, a text book, a starter book, and the sample book, with highlights, a saved word, and places, is backed up in one browser and restored in a fresh one. Every highlight, word, place, and image comes back, and the starter book downloads again. Restoring twice adds nothing, and other files are refused. The browser is asked to keep the library after the first highlight, never on a first visit.
- Offline: after one visit the app reloads without a connection on the book that was open, and a PDF and an EPUB import and render offline. The first visit is not cross-origin isolated and the reload is, so these run isolated. A new version is offered, downloads only the file that changed, keeps the open page on its version until Reload, then takes over and clears the old files. Chrome finds nothing stopping an install, and every icon has its stated size.
- Translation on the device, with Mozilla's real models: the first translation offers the 15 MB download, shows its progress, and then translates in the browser; a word and a whole sentence come out in Persian, and Persian comes out in English ("The house is at the end of the street."). Nothing is sent to MyMemory. After a reload without a connection, now cross-origin isolated, the device still translates. Each direction downloads only its own files, and switching back and forth keeps working. Choosing MyMemory instead is kept; translating online once keeps the device as the service; a pair with no model says so and translates online only when asked.
- PDFs in an older Safari: with the page and the PDF worker stripped of what Safari 18 and 26.2 added (Map's `getOrInsertComputed`, `Math.sumPrecise`, `Promise.try`, `URL.parse` and others), an English and a Persian PDF import and draw their pages with their text, and nothing fails. With PDF.js's modern build the same test fails.
- Dictation, with TinyASR's real model and recorded speech (Kristin reading Lewis Carroll, Ganji in Persian) played through Chromium's fake microphone: nothing downloads until asked; the download shows its progress and fetches each file once; the English is written down word for word as it is said, the first words seconds before the last, after the text that was there; while listening the header's microphone is lit and the text box waits; Stop turns the microphone off, and so does closing the drawer; Copy works; after a reload the text is kept and nothing downloads again. In a second browser with the same storage and no server at all, the Persian is written down word for word, right to left, offline. On an emulated Pixel 7, changing from English to Persian while listening loses no word. A failed download says so and can be retried; no microphone, and a refused microphone, each say what to do.
- Persistent zoom, keyboard navigation, focus mode, the night theme, and notebook export.
- Highlight then translate without reselecting, and translate then highlight without closing the popup.

Checked once by hand: a 37-page Persian law text exported by pdfFactory, which draws words backwards in joined shapes, reads in order on every page, aloud too, and a selection covers the words it names; two illustrated Project Gutenberg EPUBs (every image loaded, every internal link reached its target, decorated first letters showed as drop caps); a speech recognizer (Whisper) transcribed Kristin and Cori word for word, and Ganji's Persian almost word for word, numbers included (Amir less well); in WebKit (WebKitGTK 2.52 with `SharedArrayBuffer` on) the engine ran on four threads, and a thread whose script failed, or never came, gave way to one thread; and highlighting works while translation is unavailable. For dictation: in WebKit (WebKitGTK 2.52), which has no relaxed SIMD and so runs TinyASR's plain engine, the worker loaded the model from its cache in 0.6 s and wrote both recordings down word for word, and the microphone's worklet loaded; WebKit here has no sound output, so the microphone itself was not tried there. TinyASR's speed was measured in Node with the engine's clock slowed down, as described under [Dictate](#dictate). Real phones and Safari itself were not tested.

## Dependencies

PDF rendering uses Mozilla PDF.js (Apache 2.0). EPUB unpacking uses fflate (MIT). The starter books come from Project Gutenberg (<https://www.gutenberg.org>). The PDF.js license is included in `dist/PDFJS-LICENSE.txt`, and the text layer stylesheet keeps its upstream notice.

Translation on the device uses Bergamot Translator (MPL 2.0, <https://github.com/browsermt/bergamot-translator>), unmodified from its npm package, with Mozilla's Firefox Translations models (MPL 2.0). The site serves both in `dist/translate/`, with `LICENSES.txt` and `MPL-2.0.txt`.

Natural voices use ONNX Runtime Web (MIT) and piper-phonemize (MIT) with eSpeak NG, from the `@diffusionstudio/piper-wasm` build. eSpeak NG is licensed under the GPL, version 3 or later: the site serves it as its own files in `dist/voice/`, with `LICENSES.txt` (where its source is) and `GPL-3.0.txt`. To ship Margin under terms that do not allow that, replace the phonemizer. The build keeps only eSpeak's English and Persian dictionaries, 1.3 MB of its 18 MB.

Dictation uses TinyASR (Apache 2.0, <https://github.com/dkaraush/tinyasr>), Telegram's on-device speech recognition, its WebAssembly engine unmodified. The site serves it in `dist/dictate/`, with `LICENSES.txt` and `Apache-2.0.txt`. Its English and Persian model (Apache 2.0, trained mostly on the YODAS v3 dataset, CC BY 3.0) and Silero VAD (MIT) are downloaded by the browser from Hugging Face.
