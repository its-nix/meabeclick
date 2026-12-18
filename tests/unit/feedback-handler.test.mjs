/**
 * POST /api/feedback end to end, minus the HTTP server: the order of checks,
 * the status codes the page relies on, and that junk never spends rate-limit
 * budget. The route file itself is a one-line call to this handler.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DB_PATH = join(await mkdtemp(join(tmpdir(), 'feedback-handler-')), 'results.db');

const { handle } = await import('../../src/lib/server/db.ts');
const { handleFeedbackPost } = await import('../../src/lib/server/feedback-handler.ts');
const { FEEDBACK_IP_MAX } = await import('../../src/lib/server/feedback-rate-limit.ts');

const posts = [];
const cfg = () => ({
  token: 'tok',
  repo: 'its-nix/meabeclick',
  fetchImpl: async (url, init) => {
    posts.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ html_url: 'https://github.com/its-nix/meabeclick/issues/1' }), { status: 201 });
  },
});
const request = (body, type = 'application/json') =>
  new Request('http://x/api/feedback', {
    method: 'POST',
    headers: { 'content-type': type },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
const call = (body, ip, type) => handleFeedbackPost(request(body, type), () => ip, cfg);
const rows = () => handle().prepare(`SELECT COUNT(*) AS n FROM site_feedback`).get().n;

test('a valid message is stored, filed and answered with ok', async () => {
  const before = rows();
  const res = await call({ message: 'האתר מעולה', page: '/booking' }, '10.1.0.1');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  assert.equal(rows(), before + 1);
  assert.equal(posts.at(-1).title, 'האתר מעולה');
});

test('a filled honeypot looks like success but stores and files nothing', async () => {
  const before = rows();
  const sent = posts.length;
  const res = await call({ message: 'ספאם', hp_field: 'http://spam' }, '10.1.0.2');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  assert.equal(rows(), before);
  assert.equal(posts.length, sent);
});

test('an empty message, a non-object and malformed JSON are all 400 "bad message"', async () => {
  for (const body of [{ message: '   ' }, { page: '/x' }, '"text"', '{not json']) {
    const res = await call(body, '10.1.0.3');
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.deepEqual(await res.json(), { error: 'bad message' });
  }
});

test('the 6th valid message from one IP in an hour is 429 and is not stored', async () => {
  const before = rows();
  for (let i = 0; i < FEEDBACK_IP_MAX; i++) {
    assert.equal((await call({ message: `הודעה ${i}` }, '10.1.0.4')).status, 200);
  }
  const res = await call({ message: 'שישית' }, '10.1.0.4');
  assert.equal(res.status, 429);
  assert.deepEqual(await res.json(), { error: 'too many' });
  assert.equal(rows(), before + FEEDBACK_IP_MAX);
  // Another visitor is unaffected.
  assert.equal((await call({ message: 'אחר' }, '10.1.0.5')).status, 200);
});

test('junk from one IP never uses up that IP\'s message budget', async () => {
  for (let i = 0; i < FEEDBACK_IP_MAX * 3; i++) {
    await call({ message: '' }, '10.1.0.6');
    await call({ message: 'x', hp_field: 'bot' }, '10.1.0.6');
    await call('{bad', '10.1.0.6');
  }
  for (let i = 0; i < FEEDBACK_IP_MAX; i++) {
    assert.equal((await call({ message: `אמיתית ${i}` }, '10.1.0.6')).status, 200, `message ${i + 1}`);
  }
});

test('a failing client address lookup is a 500 and the message is not stored', async () => {
  const before = rows();
  const res = await handleFeedbackPost(request({ message: 'hi' }), () => { throw new Error('no address'); }, cfg);
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { error: 'server' });
  assert.equal(rows(), before);
});

test('the answer to a bad request never echoes the message', async () => {
  const res = await call('{"message": "סודי 052-1234567" ', '10.1.0.7');
  assert.doesNotMatch(await res.text(), /סודי|052/);
});
