import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, test } from 'node:test';
import { FILE_TYPES, MODELS, bucketUrl, deviceModel, downloadSize, languageName, servedPath } from '../src/translation-models.js';

const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, '..');
const dist = path.join(root, 'dist');
const sha256 = data => crypto.createHash('sha256').update(data).digest('hex');

describe('the translation models', () => {
  test('each direction lists its three files with sizes and hashes', () => {
    assert.deepEqual(Object.keys(MODELS), ['en-fa', 'fa-en']);
    for (const [key, model] of Object.entries(MODELS)) {
      assert.match(model.release, /^[\w-]+$/, key);
      for (const type of FILE_TYPES) {
        const file = model[type];
        assert.ok(file.name.includes(key.replace('-', '')), `${key} ${type}: ${file.name}`);
        assert.match(file.sha256, /^[0-9a-f]{64}$/);
        assert.match(file.gzipSha256, /^[0-9a-f]{64}$/);
        assert.ok(file.gzipSize > 0 && file.gzipSize < file.size, `${key} ${type}`);
      }
      // The engine loads a model whose name says which arithmetic it uses.
      assert.match(model.model.name, /\.intgemm\.alphas\.bin$/);
    }
  });

  test('are taken from Mozilla’s bucket and served beside the app, outside git', () => {
    const file = MODELS['en-fa'].lex;
    assert.equal(bucketUrl('en-fa', file), `https://storage.googleapis.com/moz-fx-translations-data--303e-prod-translations-data/models/en-fa/${MODELS['en-fa'].release}/exported/lex.50.50.enfa.s2t.bin.gz`);
    assert.equal(servedPath('en-fa', file), 'translate/models/en-fa/lex.50.50.enfa.s2t.bin.gz');
    assert.match(fs.readFileSync(path.join(root, '.gitignore'), 'utf8'), /^\/dist\/translate\/models\/$/m);
  });

  test('a pair has a model on the device only when one translates it directly', () => {
    assert.equal(deviceModel('en', 'fa'), 'en-fa');
    assert.equal(deviceModel('fa', 'en'), 'fa-en');
    assert.equal(deviceModel('en', 'de'), null);
    assert.equal(deviceModel('de', 'fa'), null);
    assert.equal(deviceModel('fa', 'fa'), null);
    assert.equal(deviceModel('to', 'String'), null);
  });

  test('the download size is what the reader’s browser downloads', () => {
    assert.equal(downloadSize('en-fa'), 13058508 + 1728367 + 416223);
    assert.equal(Math.round(downloadSize('fa-en') / 1e6), 15);
  });

  test('both languages of each model are in the popup’s menus', () => {
    const html = fs.readFileSync(path.join(root, 'src/index.html'), 'utf8');
    const options = id => [...html.match(new RegExp(`<select id="${id}"[\\s\\S]*?</select>`))[0].matchAll(/value="(\w+)"/g)].map(match => match[1]);
    for (const key of Object.keys(MODELS)) {
      const [from, to] = key.split('-');
      assert.ok(options('source').includes(from) && options('target').includes(to), key);
      assert.notEqual(languageName(from), from);
      assert.notEqual(languageName(to), to);
    }
    assert.deepEqual(options('service'), ['device', 'online']);
  });
});

describe('the built translation engine', () => {
  const engine = path.join(path.dirname(require.resolve('@browsermt/bergamot-translator/package.json')), 'worker');

  test('is Bergamot exactly as published, with its license', () => {
    for (const file of ['translator-worker.js', 'bergamot-translator-worker.js', 'bergamot-translator-worker.wasm']) {
      assert.ok(fs.readFileSync(path.join(dist, 'translate', file)).equals(fs.readFileSync(path.join(engine, file))), file);
    }
    assert.match(fs.readFileSync(path.join(dist, 'translate/LICENSES.txt'), 'utf8'), /github\.com\/browsermt\/bergamot-translator/);
    assert.match(fs.readFileSync(path.join(dist, 'translate/MPL-2.0.txt'), 'utf8'), /^Mozilla Public License Version 2\.0/);
  });

  test('the service worker leaves the models to the translator’s own cache', () => {
    const worker = fs.readFileSync(path.join(dist, 'sw.js'), 'utf8');
    assert.match(worker, /"translate\/bergamot-translator-worker\.wasm"/);
    assert.doesNotMatch(worker, /translate\/models\//);
  });

  test('the models in dist/, when built, are the ones listed', { skip: !fs.existsSync(path.join(dist, 'translate/models')) }, () => {
    for (const [key, model] of Object.entries(MODELS)) {
      for (const type of FILE_TYPES) {
        const file = model[type];
        assert.equal(sha256(fs.readFileSync(path.join(dist, servedPath(key, file)))), file.gzipSha256, `${key} ${type}`);
      }
    }
  });
});
