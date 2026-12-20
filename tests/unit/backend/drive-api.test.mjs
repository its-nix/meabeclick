import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../../frontend/lib/server/db.ts';
import { driveConfig, readConnection, saveConnection } from '../../../frontend/lib/server/drive/connection.ts';
import { connectedDriveApi, createDriveApi, DriveError, MULTIPART_LIMIT, ownerAccessToken } from '../../../frontend/lib/server/drive/api.ts';
import { NOW } from './helpers.mjs';

const config = driveConfig({
  LEARNING_GOOGLE_CLIENT_ID: 'cid', LEARNING_GOOGLE_CLIENT_SECRET: 'cs', LEARNING_GOOGLE_TOKEN_KEY: 'c'.repeat(64), SITE_URL: 'https://site.example',
});

/** Records every request; `answer(url, init)` gives the Response. */
function recorder(answer) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method ?? 'GET', headers: new Headers(init.headers), body: init.body });
    return answer(String(url), init);
  };
  return { fetchImpl, calls };
}

const api = fetchImpl => createDriveApi({ accessToken: async () => 'tok', fetchImpl });
const bodyText = b => (typeof b === 'string' ? b : Buffer.from(b).toString('latin1'));

test('a small file goes up in one multipart request', async () => {
  const r = recorder(() => Response.json({ id: 'f1', size: '5' }));
  const out = await api(r.fetchImpl).upload({ name: 'a.pdf', parentId: 'p1', mimeType: 'application/pdf', bytes: new Uint8Array([1, 2, 3, 4, 5]), appProperties: { meabeclick: 'v1' } });
  assert.deepEqual(out, { id: 'f1', size: 5 });
  assert.equal(r.calls.length, 1);
  const c = r.calls[0];
  assert.equal(c.url, 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,size');
  assert.equal(c.method, 'POST');
  assert.equal(c.headers.get('authorization'), 'Bearer tok');
  const boundary = c.headers.get('content-type').match(/^multipart\/related; boundary=(.+)$/)[1];
  const text = bodyText(c.body);
  assert.ok(text.startsWith(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`));
  assert.ok(text.includes('"parents":["p1"]'));
  assert.ok(text.includes('"appProperties":{"meabeclick":"v1"}'));
  assert.ok(text.includes(`--${boundary}\r\nContent-Type: application/pdf\r\n\r\n`));
  assert.ok(text.endsWith(`\r\n--${boundary}--`));
});

test('a large file goes up through a resumable session', async () => {
  const n = MULTIPART_LIMIT + 1;
  const r = recorder((url, init) => {
    if (init.method === 'POST' && url.includes('uploadType=resumable')) return new Response(null, { status: 200, headers: { location: 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=abc' } });
    return Response.json({ id: 'big', size: String(n) });
  });
  const out = await api(r.fetchImpl).upload({ name: 'b.pdf', parentId: 'p1', mimeType: 'application/pdf', bytes: new Uint8Array(n), appProperties: {} });
  assert.deepEqual(out, { id: 'big', size: n });
  assert.equal(r.calls.length, 2);
  assert.equal(r.calls[0].headers.get('x-upload-content-type'), 'application/pdf');
  assert.equal(r.calls[0].headers.get('x-upload-content-length'), String(n));
  assert.equal(r.calls[1].method, 'PUT');
  assert.equal(r.calls[1].url, 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=abc');
  assert.equal(r.calls[1].body.byteLength, n);
});

test('an upload whose size does not match is refused', async () => {
  const r = recorder(() => Response.json({ id: 'f1', size: '4' }));
  await assert.rejects(api(r.fetchImpl).upload({ name: 'a', parentId: 'p', mimeType: 'text/plain', bytes: new Uint8Array(5), appProperties: {} }), { code: 'unexpected' });
});

test('Drive answers map to error codes', async () => {
  const err = (status, reason) => () => new Response(JSON.stringify({ error: { errors: reason ? [{ reason }] : [], status: reason } }), { status });
  const cases = [
    [err(401), 'authorization'],
    [err(429), 'quota'],
    [err(403, 'userRateLimitExceeded'), 'quota'],
    [err(403, 'rateLimitExceeded'), 'quota'],
    [err(403, 'accessNotConfigured'), 'api-setup'],
    [() => new Response(JSON.stringify({ error: { status: 'PERMISSION_DENIED', details: [{ reason: 'SERVICE_DISABLED' }] } }), { status: 403 }), 'api-setup'],
    [err(403, 'insufficientFilePermissions'), 'permissions'],
    [err(404), 'not-found'],
    [() => { throw new TypeError('fetch failed'); }, 'network'],
    [err(500), 'unexpected'],
  ];
  for (const [answer, code] of cases) {
    const r = recorder(answer);
    await assert.rejects(api(r.fetchImpl).rename('f1', 'x'), e => e instanceof DriveError && e.code === code, code);
  }
});

test('trashing a file that is already gone counts as done', async () => {
  const r = recorder(() => new Response('{}', { status: 404 }));
  await api(r.fetchImpl).trash('gone');
  assert.equal(JSON.parse(r.calls[0].body).trashed, true);
});

test('a URL off Google is never called', async () => {
  const r = recorder(url => {
    if (url.includes('uploadType=resumable')) return new Response(null, { status: 200, headers: { location: 'https://evil.example/x' } });
    return Response.json({ id: 'x', size: '0' });
  });
  await assert.rejects(api(r.fetchImpl).upload({ name: 'b', parentId: 'p', mimeType: 'application/pdf', bytes: new Uint8Array(MULTIPART_LIMIT + 1), appProperties: {} }), { code: 'unexpected' });
  assert.ok(r.calls.every(c => !c.url.startsWith('https://evil.example')));
});

test('folders, moves and renames send the right requests', async () => {
  const r = recorder(() => Response.json({ id: 'd1' }));
  const a = api(r.fetchImpl);
  assert.deepEqual(await a.createFolder('MeaBeclick', null, { meabeclick: 'v1', meabeclickKey: 'root' }), { id: 'd1' });
  const folder = JSON.parse(r.calls[0].body);
  assert.equal(folder.mimeType, 'application/vnd.google-apps.folder');
  assert.equal(folder.parents, undefined);
  await a.createFolder('library', 'd1', {});
  assert.deepEqual(JSON.parse(r.calls[1].body).parents, ['d1']);
  await a.move('f1', 'from', 'to');
  assert.match(r.calls[2].url, /\/drive\/v3\/files\/f1\?.*addParents=to.*removeParents=from|removeParents=from.*addParents=to/);
  assert.equal(r.calls[2].method, 'PATCH');
  await a.rename('f1', 'new');
  assert.equal(JSON.parse(r.calls[3].body).name, 'new');
});

test('downloads return the bytes', async () => {
  const r = recorder(() => new Response(new Uint8Array([9, 8, 7])));
  assert.deepEqual([...(await api(r.fetchImpl).download('f1'))], [9, 8, 7]);
  assert.equal(r.calls[0].url, 'https://www.googleapis.com/drive/v3/files/f1?alt=media');
});

test('sharing gives a named viewer and never a link', async () => {
  const r = recorder(() => Response.json({ id: 'perm1' }));
  assert.deepEqual(await api(r.fetchImpl).shareAsViewer('root', 'nikol@example.com'), { permissionId: 'perm1' });
  assert.match(r.calls[0].url, /^https:\/\/www\.googleapis\.com\/drive\/v3\/files\/root\/permissions\?/);
  assert.match(r.calls[0].url, /sendNotificationEmail=false/);
  assert.deepEqual(JSON.parse(r.calls[0].body), { type: 'user', role: 'reader', emailAddress: 'nikol@example.com' });
});

function connected() {
  const db = openDatabase(':memory:');
  db.prepare("INSERT INTO tutors (email, name, role, created_at) VALUES ('owner@example.com', 'Owner', 'owner', ?)").run(NOW);
  saveConnection(db, config, { googleEmail: 'owner@example.com', refreshToken: 'rt', tutorId: 1 }, new Date(NOW));
  return db;
}

test('the access token is reused for 45 minutes', async () => {
  const db = connected();
  let t = new Date(NOW);
  const r = recorder(() => Response.json({ access_token: 'fresh', expires_in: 3599 }));
  const token = ownerAccessToken({ db, config, fetchImpl: r.fetchImpl, now: () => t });
  assert.equal(await token(), 'fresh');
  t = new Date(t.getTime() + 44 * 60_000);
  await token();
  assert.equal(r.calls.length, 1);
  assert.equal(new URLSearchParams(String(r.calls[0].body)).get('grant_type'), 'refresh_token');
  t = new Date(new Date(NOW).getTime() + 45 * 60_000 + 1);
  await token();
  assert.equal(r.calls.length, 2);
});

test('a revoked refresh token marks the connection broken', async () => {
  const db = connected();
  const r = recorder(() => new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 }));
  const token = ownerAccessToken({ db, config, fetchImpl: r.fetchImpl, now: () => new Date(NOW) });
  await assert.rejects(token(), { code: 'authorization' });
  const c = readConnection(db, config);
  assert.equal(c.status, 'broken');
  assert.equal(c.reason, 'invalid_grant');
  assert.equal(connectedDriveApi({ db, config, fetchImpl: r.fetchImpl, now: () => new Date(NOW) }), null);
});

test('a working refresh repairs a broken connection', async () => {
  const db = connected();
  db.prepare("UPDATE drive_connection SET status = 'broken', status_reason = 'network'").run();
  const r = recorder(() => Response.json({ access_token: 'fresh' }));
  await ownerAccessToken({ db, config, fetchImpl: r.fetchImpl, now: () => new Date(NOW) })();
  assert.equal(readConnection(db, config).status, 'ok');
});

test('there is no Drive client without an ok connection', () => {
  const db = openDatabase(':memory:');
  assert.equal(connectedDriveApi({ db, config, now: () => new Date(NOW) }), null);
  assert.equal(connectedDriveApi({ db, config: null, now: () => new Date(NOW) }), null);
  assert.notEqual(connectedDriveApi({ db: connected(), config, now: () => new Date(NOW) }), null);
});
