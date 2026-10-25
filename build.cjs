const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

async function build() {
  fs.mkdirSync('dist', { recursive: true });
  fs.copyFileSync('reader.html', 'dist/index.html');
  await esbuild.build({
    entryPoints: ['app.js'],
    bundle: true,
    format: 'esm',
    outdir: 'dist',
    entryNames: 'app',
    minify: true,
  });
  const pdfRoot = path.dirname(require.resolve('pdfjs-dist/package.json'));
  fs.copyFileSync(path.join(pdfRoot, 'build/pdf.worker.min.mjs'), 'dist/pdf.worker.min.mjs');
  for (const directory of ['cmaps', 'standard_fonts', 'wasm']) {
    fs.cpSync(path.join(pdfRoot, directory), path.join('dist', directory), { recursive: true });
  }
  fs.copyFileSync(path.join(pdfRoot, 'LICENSE'), 'dist/PDFJS-LICENSE.txt');
  console.log('Built Margin into dist/');
}

build().catch(error => { console.error(error); process.exitCode = 1; });
