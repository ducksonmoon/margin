/**
 * Builds Margin into dist/: bundles src/ with esbuild, copies the starter
 * books, and copies the PDF.js worker and the resources it loads at runtime
 * (character maps, standard fonts and WebAssembly image decoders).
 *
 *   node build.cjs          build into dist/
 *   node build.cjs --check  bundle in memory only, to catch syntax and import errors
 */

const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

const root = __dirname;
const dist = path.join(root, 'dist');
const checkOnly = process.argv.includes('--check');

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
  if (checkOnly) {
    console.log('Margin bundles without errors.');
    return;
  }

  fs.copyFileSync(path.join(root, 'src/index.html'), path.join(dist, 'index.html'));
  fs.cpSync(path.join(root, 'src/books'), path.join(dist, 'books'), { recursive: true });

  const pdfjs = path.dirname(require.resolve('pdfjs-dist/package.json'));
  fs.copyFileSync(path.join(pdfjs, 'build/pdf.worker.min.mjs'), path.join(dist, 'pdf.worker.min.mjs'));
  for (const directory of ['cmaps', 'standard_fonts', 'wasm']) {
    fs.cpSync(path.join(pdfjs, directory), path.join(dist, directory), { recursive: true });
  }
  fs.copyFileSync(path.join(pdfjs, 'LICENSE'), path.join(dist, 'PDFJS-LICENSE.txt'));

  console.log('Built Margin into dist/');
}

build().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
