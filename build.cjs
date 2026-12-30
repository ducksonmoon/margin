/**
 * Builds Margin into dist/: bundles src/ with esbuild, copies the starter
 * books, and copies the PDF.js worker and the resources it loads at runtime
 * (character maps, standard fonts and WebAssembly image decoders). The
 * natural voices' worker goes into dist/voice/, with the ONNX Runtime and
 * eSpeak NG files it loads, and the translation engine into dist/translate/,
 * with Mozilla's translation models in dist/translate/models/: these are
 * downloaded from Mozilla's public bucket (kept in node_modules/.cache so
 * they are fetched once), checked against src/translation-models.js, and not
 * committed. Dictation's worker goes into dist/dictate/, with TinyASR's
 * engine, downloaded from the TinyASR project at the commit
 * src/dictation-models.js names and checked against its hashes. Last comes
 * the service worker, which lists every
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
    // ONNX Runtime's engine stays a file of its own, ort-wasm-simd-threaded.mjs:
    // its threads are workers that load it, and they must not load this worker.
    conditions: ['onnxruntime-web-use-extern-wasm'],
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
  for (const file of ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) fs.copyFileSync(path.join(ort, file), path.join(voice, file));
  fs.copyFileSync(path.join(root, 'src/licenses/natural-voices.txt'), path.join(voice, 'LICENSES.txt'));
  fs.copyFileSync(path.join(root, 'src/licenses/GPL-3.0.txt'), path.join(voice, 'GPL-3.0.txt'));
}

/** Downloaded translation models, by their compressed SHA-256, so each is fetched once. */
const MODEL_DOWNLOADS = path.join(root, 'node_modules', '.cache', 'margin-translation-models');
/** Where the models are served from, relative to dist/. Not committed, and not listed in the service worker. */
const MODELS_DIRECTORY = 'translate/models/';

const sha256 = data => crypto.createHash('sha256').update(data).digest('hex');

/**
 * Puts each translation model file in `destination` (dist/ by default) as
 * src/translation-models.js lists it, downloading it from Mozilla's bucket
 * the first time. A file is used only if its compressed and uncompressed
 * hashes both match.
 */
async function fetchTranslationModels(destination = dist) {
  const { FILE_TYPES, MODELS, bucketUrl, servedPath } = await import('./src/translation-models.js');
  const zlib = require('node:zlib');
  fs.mkdirSync(MODEL_DOWNLOADS, { recursive: true });
  for (const [key, model] of Object.entries(MODELS)) {
    for (const type of FILE_TYPES) {
      const file = model[type];
      const kept = path.join(MODEL_DOWNLOADS, `${file.gzipSha256}.gz`);
      if (!fs.existsSync(kept) || sha256(fs.readFileSync(kept)) !== file.gzipSha256) {
        const url = bucketUrl(key, file);
        let gzip;
        try {
          const response = await fetch(url);
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          gzip = Buffer.from(await response.arrayBuffer());
        } catch (error) {
          throw new Error(`Could not download the ${key} translation model's ${type} file from ${url}: ${error.message}`);
        }
        if (sha256(gzip) !== file.gzipSha256 || sha256(zlib.gunzipSync(gzip)) !== file.sha256) {
          throw new Error(`The ${key} ${type} file from Mozilla's bucket is not the one src/translation-models.js lists.`);
        }
        fs.writeFileSync(`${kept}.part`, gzip);
        fs.renameSync(`${kept}.part`, kept);
      }
      const served = path.join(destination, servedPath(key, file));
      fs.mkdirSync(path.dirname(served), { recursive: true });
      fs.copyFileSync(kept, served);
    }
  }
}

/** Copies the translation engine (Bergamot, unmodified) and its license into dist/translate/. */
function copyTranslationEngine() {
  const engine = path.join(path.dirname(require.resolve('@browsermt/bergamot-translator/package.json')), 'worker');
  const translate = path.join(dist, 'translate');
  fs.mkdirSync(translate, { recursive: true });
  for (const file of ['translator-worker.js', 'bergamot-translator-worker.js', 'bergamot-translator-worker.wasm']) {
    fs.copyFileSync(path.join(engine, file), path.join(translate, file));
  }
  fs.copyFileSync(path.join(root, 'src/licenses/translation.txt'), path.join(translate, 'LICENSES.txt'));
  fs.copyFileSync(path.join(root, 'src/licenses/MPL-2.0.txt'), path.join(translate, 'MPL-2.0.txt'));
}

/** Downloaded TinyASR engine files, by their SHA-256, so each is fetched once. */
const ENGINE_DOWNLOADS = path.join(root, 'node_modules', '.cache', 'margin-tinyasr');

/** The TinyASR engine file `name`, downloaded the first time from the commit src/dictation-models.js names. */
async function tinyasrFile(name, hash, url) {
  const kept = path.join(ENGINE_DOWNLOADS, hash);
  if (fs.existsSync(kept) && sha256(fs.readFileSync(kept)) === hash) return fs.readFileSync(kept);
  let data;
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    data = Buffer.from(await response.arrayBuffer());
  } catch (error) {
    throw new Error(`Could not download TinyASR's ${name} from ${url}: ${error.message}`);
  }
  if (sha256(data) !== hash) throw new Error(`TinyASR's ${name} from ${url} is not the one src/dictation-models.js lists.`);
  fs.mkdirSync(ENGINE_DOWNLOADS, { recursive: true });
  fs.writeFileSync(`${kept}.part`, data);
  fs.renameSync(`${kept}.part`, kept);
  return data;
}

/** Builds dictation's worker into dist/dictate/, with the microphone's worklet, TinyASR's engine and its license. */
async function buildDictation() {
  const dictate = path.join(dist, 'dictate');
  await esbuild.build({
    entryPoints: [path.join(root, 'src/dictation-worker.js')],
    bundle: true,
    format: 'esm',
    minify: true,
    outfile: path.join(dictate, 'worker.js'),
    write: !checkOnly,
    logLevel: 'warning',
  });
  // The worklet is a module of its own, which the page adds to its audio context.
  await esbuild.build({
    entryPoints: [path.join(root, 'src/microphone-worklet.js')],
    minify: true,
    outfile: path.join(dictate, 'microphone.js'),
    write: !checkOnly,
    logLevel: 'warning',
  });
  if (checkOnly) return;

  const { ENGINE_FILES, engineUrl } = await import('./src/dictation-models.js');
  for (const [name, hash] of Object.entries(ENGINE_FILES)) {
    const data = await tinyasrFile(name, hash, engineUrl(name));
    fs.writeFileSync(path.join(dictate, name === 'LICENSE' ? 'Apache-2.0.txt' : name), data);
  }
  fs.copyFileSync(path.join(root, 'src/licenses/dictation.txt'), path.join(dictate, 'LICENSES.txt'));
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

const shortHash = data => sha256(data).slice(0, 16);

/**
 * Builds the service worker (src/sw.js) with the list of files it serves:
 * `FILES` maps each path in dist/ to a hash of its content, `SHELL` names the
 * ones saved on install, and `VERSION` changes whenever any file does.
 */
async function buildServiceWorker() {
  const files = {};
  if (!checkOnly) {
    for (const file of listFiles(dist)) {
      // The models are kept by the translator in a cache of their own, and are not committed.
      if (file !== 'sw.js' && !file.startsWith(MODELS_DIRECTORY)) files[file] = shortHash(fs.readFileSync(path.join(dist, file)));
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
  await buildDictation();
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
  // The legacy build, as src/pdf.js imports: it runs in Safari before 26.2.
  fs.copyFileSync(path.join(pdfjs, 'legacy/build/pdf.worker.min.mjs'), path.join(dist, 'pdf.worker.min.mjs'));
  for (const directory of ['cmaps', 'standard_fonts', 'wasm']) {
    fs.cpSync(path.join(pdfjs, directory), path.join(dist, directory), { recursive: true });
  }
  fs.copyFileSync(path.join(pdfjs, 'LICENSE'), path.join(dist, 'PDFJS-LICENSE.txt'));
  copyTranslationEngine();
  await fetchTranslationModels();

  await buildServiceWorker();
  console.log('Built Margin into dist/');
}

module.exports = { fetchTranslationModels, trimEspeakData };

if (require.main === module) {
  build().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
