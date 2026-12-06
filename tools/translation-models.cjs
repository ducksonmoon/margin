/**
 * Prints the entries of MODELS in src/translation-models.js, from Mozilla's
 * public registry of Firefox Translations models.
 *
 *   node tools/translation-models.cjs
 *
 * For each direction it takes the released "tiny" model, the kind the
 * Bergamot engine Margin ships (@browsermt/bergamot-translator 0.4) can
 * load, downloads its files, and prints their sizes and SHA-256 hashes,
 * compressed as the bucket holds them and uncompressed as the engine reads
 * them. Larger "base" models need Mozilla's newer engine builds.
 */

const crypto = require('node:crypto');
const zlib = require('node:zlib');

const REGISTRY = 'https://storage.googleapis.com/moz-fx-translations-data--303e-prod-translations-data/db/models.json';
const DIRECTIONS = ['en-fa', 'fa-en'];
/** Margin's names for the registry's files. */
const FILE_TYPES = { model: 'model', lex: 'lexicalShortlist', vocab: 'vocab' };

const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

(async () => {
  const registry = await (await fetch(REGISTRY)).json();
  const lines = [];
  for (const direction of DIRECTIONS) {
    const release = registry.models[direction]?.find(model => model.architecture === 'tiny' && model.releaseStatus === 'Release');
    if (!release) throw new Error(`No released tiny model for ${direction}`);
    const [, , name] = release.files.model.path.split('/');
    lines.push(`  '${direction}': {`, `    release: '${name}',`);
    for (const [type, registryName] of Object.entries(FILE_TYPES)) {
      const file = release.files[registryName];
      const response = await fetch(`${registry.baseUrl}/${file.path}`);
      if (!response.ok) throw new Error(`${file.path}: HTTP ${response.status}`);
      const gzip = Buffer.from(await response.arrayBuffer());
      const bytes = zlib.gunzipSync(gzip);
      if (file.uncompressedHash && file.uncompressedHash !== sha256(bytes)) throw new Error(`${file.path} does not match the registry`);
      const fileName = file.path.split('/').at(-1).replace(/\.gz$/, '');
      lines.push(`    ${type}: { name: '${fileName}', size: ${bytes.length}, sha256: '${sha256(bytes)}', gzipSize: ${gzip.length}, gzipSha256: '${sha256(gzip)}' },`);
    }
    lines.push('  },');
  }
  console.log(lines.join('\n'));
})();
