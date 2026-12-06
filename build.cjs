/**
 * Builds Margin into dist/: bundles src/ with esbuild, copies the starter
 * books, and copies the PDF.js worker and the resources it loads at runtime
 * (character maps, standard fonts and WebAssembly image decoders). The
 * natural voices' worker goes into dist/voice/, with the ONNX Runtime and
 * eSpeak NG files it loads. Last comes the service worker, which lists every
 * file written with a hash of its content, so the app works offline and a
 * new version only downloads what changed.
 *
 *   node build.cjs          build into dist/
 *   node build.cjs --check  bundle in memory only, to catch syntax and import errors
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

const root = __dirname;
const dist = path.join(root, 'dist');
const checkOnly = process.argv.includes('--check');

/** The languages of the natural voices (src/natural-voices.js): eSpeak keeps only their dictionaries. */
const VOICE_DICTIONARIES = ['en', 'fa'];

/**
 * Cuts eSpeak NG's data down to what the natural voices use. Its
 * pronunciation dictionaries for other languages are 17 of its 18 MB; the
 * rest (phoneme tables, language settings) is small and kept whole. The
 * loader carries a list of the files and where each starts in the data,
 * which is rewritten to match. Returns `{ source, data }`.
 */
function trimEspeakData(source, data, dictionaries = VOICE_DICTIONARIES) {
  const match = source.match(/loadPackage\((\{"files":.*?"remote_package_size":\d+\})\)/s);
  if (!match) throw new Error('The phonemizer has changed: its list of eSpeak files was not found.');
  const metadata = JSON.parse(match[1]);
  const wanted = new Set(dictionaries.map(language => `/espeak-ng-data/${language}_dict`));
  const files = [];
  const parts = [];
  let size = 0;
  for (const file of metadata.files) {
    if (file.filename.endsWith('_dict') && !wanted.delete(file.filename)) continue;
    const bytes = data.subarray(file.start, file.end);
    files.push({ ...file, start: size, end: size + bytes.length });
    parts.push(bytes);
    size += bytes.length;
  }
  if (wanted.size) throw new Error(`eSpeak has no ${[...wanted].join(', ')}.`);
  const trimmed = JSON.stringify({ ...metadata, files, remote_package_size: size });
  return { source: source.replace(match[1], () => trimmed), data: Buffer.concat(parts) };
}

/** Builds the natural voices' worker and copies the files it loads into dist/voice/. */
async function buildVoiceWorker() {
  const piper = path.join(path.dirname(require.resolve('@diffusionstudio/piper-wasm/package.json')), 'build');
  const phonemizer = trimEspeakData(
    fs.readFileSync(path.join(piper, 'piper_phonemize.js'), 'utf8'),
    fs.readFileSync(path.join(piper, 'piper_phonemize.data')),
  );
  const voice = path.join(dist, 'voice');
  await esbuild.build({
    entryPoints: [path.join(root, 'src/voice-worker.js')],
    bundle: true,
    format: 'esm',
    minify: true,
    outfile: path.join(voice, 'worker.js'),
    // The phonemizer's loader reads files with these when it runs in Node, never in a browser.
    external: ['fs', 'path'],
    plugins: [{
      name: 'trimmed-espeak',
      setup(build) {
        build.onLoad({ filter: /piper_phonemize\.js$/ }, () => ({ contents: phonemizer.source, loader: 'js' }));
      },
    }],
    write: !checkOnly,
    logLevel: 'warning',
  });
  if (checkOnly) return;

  fs.writeFileSync(path.join(voice, 'piper_phonemize.data'), phonemizer.data);
  fs.copyFileSync(path.join(piper, 'piper_phonemize.wasm'), path.join(voice, 'piper_phonemize.wasm'));
  // onnxruntime-web exports no package.json; its CommonJS entry is in dist/.
  const ort = path.dirname(require.resolve('onnxruntime-web'));
  fs.copyFileSync(path.join(ort, 'ort-wasm-simd-threaded.wasm'), path.join(voice, 'ort-wasm-simd-threaded.wasm'));
  fs.copyFileSync(path.join(root, 'src/licenses/natural-voices.txt'), path.join(voice, 'LICENSES.txt'));
  fs.copyFileSync(path.join(root, 'src/licenses/GPL-3.0.txt'), path.join(voice, 'GPL-3.0.txt'));
}

/** Files that make up the app itself, saved for offline use on the first visit. The rest are saved when first used. */
const SHELL = [/^index\.html$/, /^app\.(js|css)$/, /^pdf\.worker\.min\.mjs$/, /^manifest\.webmanifest$/, /^icons\//, /^books\/.*\.jpg$/];

/** Every file under `directory`, as paths relative to it with forward slashes, in a stable order. */
function listFiles(directory, prefix = '') {
  return fs.readdirSync(directory, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap(entry => (entry.isDirectory()
      ? listFiles(path.join(directory, entry.name), `${prefix}${entry.name}/`)
      : [`${prefix}${entry.name}`]));
}

const shortHash = data => crypto.createHash('sha256').update(data).digest('hex').slice(0, 16);

/**
 * Builds the service worker (src/sw.js) with the list of files it serves:
 * `FILES` maps each path in dist/ to a hash of its content, `SHELL` names the
 * ones saved on install, and `VERSION` changes whenever any file does.
 */
async function buildServiceWorker() {
  const files = {};
  if (!checkOnly) {
    for (const file of listFiles(dist)) {
      if (file !== 'sw.js') files[file] = shortHash(fs.readFileSync(path.join(dist, file)));
    }
  }
  const shell = Object.keys(files).filter(file => SHELL.some(pattern => pattern.test(file)));
  const version = shortHash(Object.entries(files).map(([file, hash]) => `${file} ${hash}`).join('\n'));
  await esbuild.build({
    entryPoints: [path.join(root, 'src/sw.js')],
    bundle: true,
    format: 'iife',
    outfile: path.join(dist, 'sw.js'),
    define: { FILES: JSON.stringify(files), SHELL: JSON.stringify(shell), VERSION: JSON.stringify(version) },
    write: !checkOnly,
    logLevel: 'warning',
  });
}

async function build() {
  await esbuild.build({
    entryPoints: [path.join(root, 'src/main.js')],
    bundle: true,
    format: 'esm',
    minify: true,
    outdir: dist,
    entryNames: 'app',
    write: !checkOnly,
    logLevel: 'warning',
  });
  await buildVoiceWorker();
  if (checkOnly) {
    await buildServiceWorker();
    console.log('Margin bundles without errors.');
    return;
  }

  fs.copyFileSync(path.join(root, 'src/index.html'), path.join(dist, 'index.html'));
  fs.copyFileSync(path.join(root, 'src/manifest.webmanifest'), path.join(dist, 'manifest.webmanifest'));
  fs.cpSync(path.join(root, 'src/icons'), path.join(dist, 'icons'), { recursive: true });
  fs.cpSync(path.join(root, 'src/books'), path.join(dist, 'books'), { recursive: true });

  const pdfjs = path.dirname(require.resolve('pdfjs-dist/package.json'));
  fs.copyFileSync(path.join(pdfjs, 'build/pdf.worker.min.mjs'), path.join(dist, 'pdf.worker.min.mjs'));
  for (const directory of ['cmaps', 'standard_fonts', 'wasm']) {
    fs.cpSync(path.join(pdfjs, directory), path.join(dist, directory), { recursive: true });
  }
  fs.copyFileSync(path.join(pdfjs, 'LICENSE'), path.join(dist, 'PDFJS-LICENSE.txt'));

  await buildServiceWorker();
  console.log('Built Margin into dist/');
}

module.exports = { trimEspeakData };

if (require.main === module) {
  build().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
