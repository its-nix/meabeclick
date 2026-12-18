// tests/characterization/harness.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, login } from './harness.mjs';
import {DatabaseSync} from 'node:sqlite';
import { bookableSlot } from '../booking-slot.mjs';

test('harness boots the built SvelteKit app and tears it down', async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const r = await fetch(`${baseUrl}/api/me`);
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { authenticated: false });
  } finally {
    await stop();
  }
});

test('harness can log in and return a usable cookie', async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const cookie = await login(baseUrl);
    const r = await fetch(`${baseUrl}/api/me`, { headers: { Cookie: cookie } });
    assert.deepEqual(await r.json(), { authenticated: true });
  } finally {
    await stop();
  }
});

test('/api/me emits x-meabeclick-release only for authenticated sessions', async () => {
  const buildSha = 'a'.repeat(40);
  const stagingImage = `ghcr.io/its-nix/meabeclick@sha256:${'b'.repeat(64)}`;
  const { baseUrl, stop } = await startServer({
    env: { BUILD_SHA: buildSha, STAGING_IMAGE: stagingImage },
  });
  try {
    const anon = await fetch(`${baseUrl}/api/me`);
    assert.equal(anon.headers.get('x-meabeclick-release'), null,
      'unauthenticated /api/me must not expose release metadata');
    assert.deepEqual(await anon.json(), { authenticated: false });

    const cookie = await login(baseUrl);
    const authed = await fetch(`${baseUrl}/api/me`, { headers: { Cookie: cookie } });
    assert.equal(authed.headers.get('x-meabeclick-release'), `${buildSha} ${stagingImage}`);
    assert.deepEqual(await authed.json(), { authenticated: true });
  } finally {
    await stop();
  }
});

test('the harness keeps lesson generation switched off', async () => {
  // The guard this asserts is easy to lose and expensive to lose quietly.
  // Generation used to be disabled purely by deleting CLAUDE_CODE_OAUTH_TOKEN
  // from the child's environment. Codex authenticates from a FILE instead
  // ($CODEX_HOME/auth.json), so on a developer machine that has run
  // `codex login` that deletion stops working, and every booking in this
  // suite starts spawning a real, billed agent run — slowly, and without
  // anything failing to say so.
  //
  // Asserted through a real booking rather than by reading harness.mjs: what
  // matters is that the server the tests drive cannot reach an agent.
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const booked = await fetch(`${baseUrl}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'תלמיד בדיקה', subject: 'מתמטיקה', level: 'כיתה ט',
        phone: '0501234567', email: 'test@example.com', durationMin: 90,
        ...bookableSlot({ day: 1, hour: 10, minutes: 90 }),
      }),
    });
    assert.equal(booked.status, 200, 'the booking itself must still succeed');

    const db=new DatabaseSync(dbPath,{readOnly:true});
    try{
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM lessons').get().n, 0, 'new bookings never invoke legacy generation');
      const job=db.prepare('SELECT student_id,state,bundle FROM native_lesson_jobs').get();
      assert.ok(job,'booking durably queues native preparation without reaching an engine');
      assert.ok(['queued','needs-preparation'].includes(job.state));
      assert.equal(job.bundle,null);
    }finally{db.close();}
  } finally {
    await stop();
  }
});

test('a port somebody else answers on is not mistaken for our server', async () => {
  // The flake this pins (2026-09-25, reproduced by running three suites at
  // once): two test files' servers raced for one port. The loser died with
  // EADDRINUSE, but the readiness probe had already been answered — by the
  // WINNER — so the losing test ran against another test's server and
  // database. Symptoms: 'fetch failed' when that other test stopped its
  // server, rows missing, 'database is locked'. Staged here by answering
  // /api/me on the first port the harness is told to use.
  const { createServer } = await import('node:http');
  const impostor = createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ impostor: true }));
  });
  const bindAddress = process.env.MEABECLICK_TEST_RUNTIME === 'next' ? '127.0.0.1' : '0.0.0.0';
  await new Promise(r => impostor.listen(0, bindAddress, r));
  const taken = impostor.address().port;
  try {
    const { baseUrl, stop } = await startServer({ ports: [taken] });
    try {
      assert.notEqual(new URL(baseUrl).port, String(taken));
      assert.deepEqual(await (await fetch(`${baseUrl}/api/me`)).json(), { authenticated: false });
    } finally { await stop(); }
  } finally {
    await new Promise(r => impostor.close(r));
  }
});
