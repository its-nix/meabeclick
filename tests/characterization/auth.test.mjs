// tests/characterization/auth.test.mjs
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import { startServer, login } from './harness.mjs';

test('rejects a wrong password with 401 and the Hebrew message', async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const r = await fetch(`${baseUrl}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'wrong' }),
    });
    assert.equal(r.status, 401);
    assert.deepEqual(await r.json(), { error: 'סיסמה שגויה' });
  } finally { await stop(); }
});

test('password login issues an HttpOnly session for the bootstrapped owner', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const r = await fetch(`${baseUrl}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'test-password' }),
    });
    assert.equal(r.status, 200);
    const cookie = r.headers.getSetCookie().find(c => c.startsWith('maab_session='));
    assert.ok(cookie, 'expected a maab_session cookie');
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Lax/);
    const [teacherId, expires] = cookie.split(';')[0].split('=')[1].split('.');
    assert.equal(Number(teacherId), 1);
    assert.ok(Number(expires) > Date.now());
    const db = new DatabaseSync(dbPath);
    try {
      assert.deepEqual(db.prepare("SELECT id FROM teachers WHERE role = 'owner'").all().map(row => row.id), [1]);
    } finally { db.close(); }
  } finally { await stop(); }
});

test('guarded API route answers 401 JSON without a session', async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const r = await fetch(`${baseUrl}/api/payments/all`);
    assert.equal(r.status, 401);
    assert.deepEqual(await r.json(), { error: 'unauthorized' });
  } finally { await stop(); }
});

test('guarded page redirects to login without a session', async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const r = await fetch(`${baseUrl}/app/dashboard`, { redirect: 'manual' });
    assert.equal(r.status, process.env.MEABECLICK_TEST_RUNTIME === 'next' ? 307 : 302);
    // requireAuth (src/lib/server/auth.ts) redirects to the extensionless
    // '/login' route with a ?next= parameter carrying where she was going,
    // so a lapsed session doesn't swallow the destination (e.g., a report form).
    assert.equal(r.headers.get('location'), '/login?next=%2Fapp%2Fdashboard');
  } finally { await stop(); }
});

test('logout clears the cookie', async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const cookie = await login(baseUrl);
    const r = await fetch(`${baseUrl}/api/logout`, { method: 'POST', headers: { Cookie: cookie, Origin: baseUrl } });
    assert.equal(r.status, 200);
    const cleared = r.headers.getSetCookie().find(c => c.startsWith('maab_session='));
    assert.match(cleared, /Max-Age=0/);
  } finally { await stop(); }
});

test('ten wrong passwords lock the client out, even with the right one', async () => {
  const { baseUrl, stop } = await startServer();
  const attempt = password => fetch(`${baseUrl}/api/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }),
  });
  try {
    for (let n = 0; n < 10; n++) assert.equal((await attempt('wrong')).status, 401);
    const locked = await attempt('test-password');
    assert.equal(locked.status, 429);
    assert.equal(locked.headers.get('set-cookie'), null);
    assert.match((await locked.json()).error, /יותר מדי ניסיונות/);
  } finally { await stop(); }
});

test('thirty wrong passwords sent at once still get at most ten checked', async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const replies = await Promise.all(Array.from({ length: 30 }, () => fetch(`${baseUrl}/api/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'wrong' }),
    })));
    const statuses = replies.map(r => r.status);
    assert.equal(statuses.filter(s => s === 401).length, 10);
    assert.equal(statuses.filter(s => s === 429).length, 20);
  } finally { await stop(); }
});

test('signing in many times with the right password is never limited', async () => {
  const { baseUrl, stop } = await startServer();
  try {
    for (let n = 0; n < 15; n++) await login(baseUrl);
  } finally { await stop(); }
});
