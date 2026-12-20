// The home page's sample quiz is graded on the server: answers never reach the page, and nothing is stored.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createSampleGameHandlers } from '../../../frontend/lib/server/sample-game/handlers.ts';

const seed = JSON.parse(readFileSync('frontend/lib/shared/sample-game.json', 'utf8'));
const version = createHash('sha256').update(JSON.stringify(seed)).digest('hex');
const game = seed.games[0];
const checked = game.rounds.find((r) => r.grading === 'checked' && r.check && r.check.kind !== 'region');

function handlers(now = () => 1_000_000) {
  return createSampleGameHandlers({ game, version, now, secure: true });
}

async function open(h) {
  const res = h.open(new Request('https://x.test/sample-game/grade'));
  const cookie = res.headers.get('set-cookie').split(';')[0];
  return { res, cookie };
}

function act(h, cookie, body) {
  return h.act(new Request('https://x.test/sample-game/grade', {
    method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body),
  }));
}

test('opening the quiz starts an anonymous session', async () => {
  const { res, cookie } = await open(handlers());
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { version });
  assert.match(cookie, /^mea_sample_game=[0-9a-f-]{36}$/);
  const set = res.headers.get('set-cookie');
  assert.match(set, /HttpOnly/);
  assert.match(set, /SameSite=Lax/);
  assert.match(set, /Secure/);
  assert.equal(res.headers.get('cache-control'), 'private, no-store');
});

test('a right answer is graded right and a wrong one gets the retry text', async () => {
  const h = handlers();
  const { cookie } = await open(h);
  const right = await act(h, cookie, { version, taskId: checked.id, action: 'attempt', input: checked.check.answer, eventId: 'e1' });
  assert.equal(right.status, 200);
  const r = await right.json();
  assert.equal(r.correct, true);
  assert.equal(r.message, checked.success);
  const wrong = await act(h, cookie, { version, taskId: checked.id, action: 'attempt', input: 999, eventId: 'e2' });
  const w = await wrong.json();
  assert.equal(w.correct, false);
  assert.equal(w.message, checked.retry);
});

test('help comes only after a try', async () => {
  const h = handlers();
  const { cookie } = await open(h);
  const early = await act(h, cookie, { version, taskId: checked.id, action: 'hint', input: '', eventId: 'h0' });
  assert.equal(early.status, 409);
  assert.equal((await early.json()).error, 'נסו קודם בעצמכם, ואז אפשר לבקש עזרה.');
  await act(h, cookie, { version, taskId: checked.id, action: 'attempt', input: 999, eventId: 'a1' });
  const hint = await (await act(h, cookie, { version, taskId: checked.id, action: 'hint', input: '', eventId: 'h1' })).json();
  assert.equal(hint.message, checked.hints[0]);
  const solution = await (await act(h, cookie, { version, taskId: checked.id, action: 'solution', input: '', eventId: 's1' })).json();
  assert.equal(solution.message, checked.solution);
});

test('a repeated event gets the same answer', async () => {
  const h = handlers();
  const { cookie } = await open(h);
  const body = { version, taskId: checked.id, action: 'attempt', input: 999, eventId: 'same' };
  const first = await (await act(h, cookie, body)).json();
  const again = await (await act(h, cookie, body)).json();
  assert.deepEqual(again, first);
  assert.equal(again.attempts, 1);
});

test('no session, an old version or a bad request is refused', async () => {
  const h = handlers();
  const none = await act(h, null, { version, taskId: checked.id, action: 'attempt', input: 1, eventId: 'x' });
  assert.equal(none.status, 409);
  const { cookie } = await open(h);
  assert.equal((await act(h, cookie, { version: 'old', taskId: checked.id, action: 'attempt', input: 1, eventId: 'x' })).status, 409);
  assert.equal((await act(h, cookie, { version, taskId: 'nope', action: 'attempt', input: 1, eventId: 'x' })).status, 404);
  assert.equal((await act(h, cookie, { version, taskId: checked.id, action: 'drop', input: 1, eventId: 'x' })).status, 400);
  const huge = await h.act(new Request('https://x.test/sample-game/grade', { method: 'POST', headers: { cookie }, body: 'x'.repeat(5000) }));
  assert.equal(huge.status, 400);
});

test('a session expires after an hour', async () => {
  let t = 1_000_000;
  const h = handlers(() => t);
  const { cookie } = await open(h);
  t += 61 * 60 * 1000;
  const res = await act(h, cookie, { version, taskId: checked.id, action: 'attempt', input: 1, eventId: 'late' });
  assert.equal(res.status, 409);
});

test('the quiz page calls the new grading route, and the route only delegates', () => {
  const quiz = readFileSync('frontend/app/sample-game/sample-quiz.tsx', 'utf8');
  assert.doesNotMatch(quiz, /\/api\//);
  assert.match(quiz, /"\/sample-game\/grade"/);
  const route = readFileSync('frontend/app/sample-game/grade/route.ts', 'utf8');
  assert.ok(route.trim().split('\n').length <= 6);
  assert.match(route, /export const GET/);
  assert.match(route, /export const POST/);
});
