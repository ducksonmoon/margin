import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';

const { createServer } = createRequire(import.meta.url)('../serve.cjs');

/** Sends a raw request path, without the URL normalization fetch would apply. */
function request(port, requestPath, method = 'GET') {
  return new Promise((resolve, reject) => {
    const outgoing = http.request({ host: '127.0.0.1', port, path: requestPath, method }, response => {
      let body = '';
      response.on('data', chunk => { body += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, type: response.headers['content-type'], body }));
    });
    outgoing.on('error', reject);
    outgoing.end();
  });
}

describe('local server', () => {
  let root;
  let server;
  let port;

  before(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'margin-serve-'));
    fs.writeFileSync(path.join(root, 'index.html'), '<!doctype html><title>Margin</title>');
    fs.writeFileSync(path.join(root, 'app.js'), 'export {};');
    server = createServer(root);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    port = server.address().port;
  });

  after(() => {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('serves index.html at the root', async () => {
    const response = await request(port, '/');
    assert.equal(response.status, 200);
    assert.equal(response.type, 'text/html; charset=utf-8');
    assert.match(response.body, /<title>Margin/);
  });

  test('serves scripts with a JavaScript type, ignoring the query string', async () => {
    const response = await request(port, '/app.js?v=2');
    assert.equal(response.status, 200);
    assert.equal(response.type, 'text/javascript; charset=utf-8');
  });

  test('missing files are 404', async () => {
    assert.equal((await request(port, '/missing.js')).status, 404);
  });

  test('encoded paths cannot leave the served directory', async () => {
    assert.equal((await request(port, '/%2e%2e%2fpackage.json')).status, 403);
  });

  test('malformed URLs are rejected instead of crashing the server', async () => {
    assert.equal((await request(port, '/%E0%A4%A')).status, 400);
    assert.equal((await request(port, '/')).status, 200);
  });

  test('only reads are allowed', async () => {
    assert.equal((await request(port, '/', 'POST')).status, 405);
    const head = await request(port, '/', 'HEAD');
    assert.equal(head.status, 200);
    assert.equal(head.body, '');
  });
});
