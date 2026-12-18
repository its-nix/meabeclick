import assert from 'node:assert/strict';
import { request } from 'node:http';
import { test } from 'node:test';
import { startServer } from './harness.mjs';

const skip = process.env.MEABECLICK_TEST_RUNTIME !== 'next' && 'Run against the unified image';

test('the unified runtime exits when production startup checks fail', { skip }, async () => {
  await assert.rejects(
    startServer({ env: { SESSION_SECRET: '' } }),
    /server exited 1 before listening:[\s\S]*refusing to start/,
  );
});

test('an https site with no ADDRESS_HEADER refuses to start, so rate limits stay per client', { skip }, async () => {
  await assert.rejects(
    startServer({ env: { ORIGIN: 'https://meabeclick.example', ADDRESS_HEADER: '' } }),
    /server exited 1 before listening:[\s\S]*ADDRESS_HEADER is unset/,
  );
});

test('a mistyped link gets the Hebrew 404 page while unknown API routes return JSON', { skip }, async t => {
  const app = await startServer();
  t.after(app.stop);
  const missing = await fetch(app.baseUrl + '/bookng');
  assert.equal(missing.status, 404);
  assert.match(missing.headers.get('content-type'), /^text\/html/);
  assert.match(await missing.text(), /הדף לא נמצא/);

  const endpoint = await fetch(app.baseUrl + '/api/not-an-endpoint');
  assert.equal(endpoint.status, 404);
  assert.deepEqual(await endpoint.json(), { message: 'Not Found' });
});

test('the runtime rejects oversized declared and chunked request bodies', { skip }, async t => {
  const app = await startServer();
  t.after(app.stop);
  const url = app.baseUrl + '/api/login';
  const body = Buffer.alloc(512 * 1024 + 1, ' ');
  const headers = { 'content-type': 'application/json' };
  const declared = await fetch(url, { method: 'POST', headers, body });
  assert.equal(declared.status, 413);

  const chunked = await new Promise((resolve, reject) => {
    const req = request(url, { method: 'POST', headers }, response => {
      response.resume();
      resolve(response.statusCode);
    });
    req.on('error', reject);
    req.write(body.subarray(0, 256 * 1024));
    req.end(body.subarray(256 * 1024));
  });
  assert.equal(chunked, 413);
});

test('the runtime passes an under-limit chunked body to the handler', { skip }, async t => {
  const app = await startServer();
  t.after(app.stop);
  const response = await new Promise((resolve, reject) => {
    const req = request(app.baseUrl + '/api/login', {
      method: 'POST', headers: { 'content-type': 'application/json' },
    }, resolve);
    req.on('error', reject);
    req.write('{"password":');
    req.end('"test-password"}');
  });
  response.resume();
  assert.equal(response.statusCode, 200);
  assert.ok(response.headers['set-cookie']?.some(cookie => cookie.startsWith('maab_session=')));
});
