/**
 * The translation models Margin runs on the reader's device: Mozilla's
 * Firefox Translations models, the ones Firefox translates pages with. Each
 * covers one direction, so English to Persian and Persian to English are
 * two. Only Persian has models of the kind Margin's engine can load (the
 * small "tiny" models) in Mozilla's public registry; other pairs are
 * translated online.
 *
 * The build takes each file from Mozilla's public bucket of models, checks
 * it against the hashes below, and puts it beside the app, compressed, in
 * dist/translate/models/ (see build.cjs). The reader's browser downloads a
 * pair's files from there once, when the reader first chooses to translate
 * on the device, and checks them again. tools/translation-models.cjs prints
 * this list from Mozilla's registry.
 *
 * Kept apart from the engine so the choice of models can be tested without
 * a browser.
 */

/** Where the build takes the models from: `<key>/<release>/exported/<name>.gz`. */
export const MODEL_BUCKET = 'https://storage.googleapis.com/moz-fx-translations-data--303e-prod-translations-data/models/';

/**
 * Each direction's release and files: the model, its shortlist of likely
 * words ("lex") and its vocabulary. `size` and `sha256` describe a file as
 * the engine reads it; `gzipSize` and `gzipSha256` as it is downloaded.
 */
export const MODELS = {
  'en-fa': {
    release: 'h1-2025_c_TYU1BOTByxOnnkAunO7g',
    model: { name: 'model.enfa.intgemm.alphas.bin', size: 17141051, sha256: '456ad3952bcc59d208c76baba4dcef340ee4239416bd760d6fec27f9a16228f8', gzipSize: 13058508, gzipSha256: '9200d122bb62c7935f9c31a2d84c5503d22c0905d4f9e965743099b7c3748c8b' },
    lex: { name: 'lex.50.50.enfa.s2t.bin', size: 3631332, sha256: '8542e7fb2bfa3a11b89f8392b8adb0dbbf863cd34569488b7c4535a91c3ae6b4', gzipSize: 1728367, gzipSha256: 'a5fc8b6d661f493767954c138c40b336e10aa8d2a1957ecb330face9e2fd36d2' },
    vocab: { name: 'vocab.enfa.spm', size: 843133, sha256: '6435d3d9d766159fe192ab90892540b438ad7adb7ab4ea4049f68d0b4cdea3bd', gzipSize: 416223, gzipSha256: '9a9961f08f3c015e8b0963d6537d931e0d3829736b9ab9766fcfaabf4f32cab4' },
  },
  'fa-en': {
    release: 'h1-2025_dyvKzoMQToKWHx7bbP-TtQ',
    model: { name: 'model.faen.intgemm.alphas.bin', size: 17141051, sha256: 'aa326306c177e11129de5bfeba518abc499c0b6005492766748a9c9ea6f4c712', gzipSize: 13071390, gzipSha256: 'b72e5c310d36cc5f92f143f44bd3d5ce645c1ba71668ec016f4a947e39880a2b' },
    lex: { name: 'lex.50.50.faen.s2t.bin', size: 3896420, sha256: '4828cb060bd4375f8aabb85fed39c18aca52b738838394546f2ddbf707a6f28e', gzipSize: 1939291, gzipSha256: '3ff28e45fbe6ef1742d65f525fda0c0be2255cb04cffdcfb0f9e1c21635dde90' },
    vocab: { name: 'vocab.faen.spm', size: 843153, sha256: 'bf36943053883d6c0fc98c2985f676a0a37042e796bad0e3df0a813d9d5393f4', gzipSize: 416123, gzipSha256: '23252b82bf5299f6e26925b0e40f0f3bf35d51c954e5d4402cc4072c62db6c24' },
  },
};

export const FILE_TYPES = ['model', 'lex', 'vocab'];

/** Where the build downloads a file from. */
export const bucketUrl = (key, file) => `${MODEL_BUCKET}${key}/${MODELS[key].release}/exported/${file.name}.gz`;

/** Where the app serves a file, relative to app.js. */
export const servedPath = (key, file) => `translate/models/${key}/${file.name}.gz`;

/** The model that translates `source` into `target` on the device, as 'en-fa', or null when there is none. */
export const deviceModel = (source, target) => (Object.hasOwn(MODELS, `${source}-${target}`) ? `${source}-${target}` : null);

/** The bytes downloaded for a model's files. */
export const downloadSize = key => FILE_TYPES.reduce((sum, type) => sum + MODELS[key][type].gzipSize, 0);

const LANGUAGE_NAMES = { en: 'English', de: 'German', fr: 'French', fa: 'Persian', es: 'Spanish', ar: 'Arabic' };

export const languageName = code => LANGUAGE_NAMES[code] ?? code;
