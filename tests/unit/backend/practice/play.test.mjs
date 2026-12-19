import test from 'node:test';
import assert from 'node:assert/strict';
import { setUpRoot } from '../../../../frontend/lib/server/drive/folders.ts';
import { approveVersion, ensureItem, writeVersion } from '../../../../frontend/lib/server/library/store.ts';
import { assign, getAssignment } from '../../../../frontend/lib/server/practice/assignments.ts';
import { bestResult, playAction, publicRounds, startPlay } from '../../../../frontend/lib/server/practice/play.ts';
import { readStudentTree } from '../../../../frontend/lib/server/tree-store.ts';
import { fakeDrive } from '../drive-fake.mjs';
import { addStudent, count, loopDb, now } from '../tutor/loop-fixture.mjs';
import { gameFile, quizContent, rightAnswer, wrongAnswer } from './fixtures.mjs';

const ROUNDS = quizContent().rounds.map(r => r.id);

async function setup() {
  const s = loopDb();
  const d = fakeDrive();
  await setUpRoot(s.db, d.api, now);
  const item = ensureItem(s.db, { kind: 'game', slot: 't:1', studentId: s.studentId, bookingId: null, reportId: null }, now);
  const v = await writeVersion({ db: s.db, drive: d.api, master: s.master, now }, item.id,
    meta => gameFile({ id: meta.id, version: meta.version }), { savedByTutorId: null, names: null });
  const deps = { db: s.db, master: s.master, drive: () => d.api, now: () => now };
  return { ...s, d, v, item, deps };
}
async function published() {
  const s = await setup();
  approveVersion(s.db, s.v.id, { kind: 'system' }, now);
  const assignmentId = assign(s.db, { studentId: s.studentId, versionId: s.v.id, reportId: null }, now);
  return { ...s, assignmentId };
}
let ev = 0;
const act = (s, playId, roundId, action, input) =>
  playAction(s.deps, { studentId: s.studentId, assignmentId: s.assignmentId, playId, roundId, action, input, eventId: `e${++ev}` });
const start = s => {
  const r = startPlay(s.deps, { studentId: s.studentId, assignmentId: s.assignmentId });
  assert.equal(r.kind, 'started');
  return r.playId;
};
/** Plays every round once with answer(roundId); returns every reply. */
async function play(s, answer) {
  const playId = start(s);
  const replies = [];
  for (const id of ROUNDS) replies.push(await act(s, playId, id, 'attempt', answer(id)));
  return { playId, replies };
}

test('an assignment needs an approved version', async () => {
  const s = await setup();
  assert.throws(() => assign(s.db, { studentId: s.studentId, versionId: s.v.id, reportId: null }, now), /not approved/);
  approveVersion(s.db, s.v.id, { kind: 'system' }, now);
  const id = assign(s.db, { studentId: s.studentId, versionId: s.v.id, reportId: null }, now);
  assert.equal(assign(s.db, { studentId: s.studentId, versionId: s.v.id, reportId: null }, now), id);
  const a = getAssignment(s.db, id);
  assert.equal(a.kind, 'game');
  assert.equal(a.status, 'open');
  assert.equal(a.itemId, s.item.id);
});

test('the score is computed on the server, never taken from the browser', async () => {
  const s = await published();
  const { replies } = await play(s, id => (['r9', 'r10'].includes(id) ? wrongAnswer(id) : rightAnswer(id)));
  assert.deepEqual(replies.slice(0, -1).map(r => r.finished), Array(9).fill(null));
  const last = replies.at(-1);
  assert.equal(last.kind, 'ok');
  assert.deepEqual({ ...last.finished, resultId: undefined }, { resultId: undefined, correct: 8, total: 10, passed: true });

  const playId = start(s);
  assert.deepEqual(await act(s, playId, 'r1', 'attempt', { correct: true }), { kind: 'refused', code: 'invalid' });
  const r = await act(s, playId, 'r1', 'attempt', 'true');
  assert.equal(r.kind, 'ok');
  assert.equal(r.correct, false);
});

test('a round counts only on its first attempt', async () => {
  const s = await published();
  const playId = start(s);
  const finished = [];
  for (const id of ROUNDS) {
    finished.push((await act(s, playId, id, 'attempt', wrongAnswer(id))).finished);
    const right = await act(s, playId, id, 'attempt', rightAnswer(id));
    assert.equal(right.correct, true);
    finished.push(right.finished);
  }
  const done = finished.filter(Boolean);
  assert.equal(done.length, 1);
  assert.equal(done[0].correct, 0);
  assert.equal(done[0].passed, false);
});

test('hint and solution need an attempt first', async () => {
  const s = await published();
  const playId = start(s);
  assert.deepEqual(await act(s, playId, 'r1', 'hint'), { kind: 'refused', code: 'attempt-first' });
  assert.deepEqual(await act(s, playId, 'r1', 'solution'), { kind: 'refused', code: 'attempt-first' });
  await act(s, playId, 'r1', 'attempt', 0);
  const hints = quizContent().rounds[0].hints;
  assert.equal((await act(s, playId, 'r1', 'hint')).message, hints[0]);
  assert.equal((await act(s, playId, 'r1', 'hint')).message, hints[1]);
  assert.equal((await act(s, playId, 'r1', 'hint')).message, hints[1]);
  const sol = await act(s, playId, 'r1', 'solution');
  assert.equal(sol.message, quizContent().rounds[0].solution);
  assert.equal(sol.correct, null);
});

test('a pass turns the skill green once, with the result as evidence', async () => {
  const s = await published();
  const { replies } = await play(s, rightAnswer);
  const resultId = replies.at(-1).finished.resultId;
  const tree = readStudentTree(s.db, s.studentId, s.master);
  const skill = tree.computed.skills['alg.mid.a'];
  assert.equal(skill.color, 'green');
  const event = tree.events.find(e => e.id === skill.cause.eventId);
  assert.deepEqual([event.source, event.actorTutorId, event.ref], ['game', null, `game-result:${resultId}`]);
  assert.equal(getAssignment(s.db, s.assignmentId).status, 'passed');
  const events = count(s.db, 'tree_events');
  await play(s, rightAnswer);
  assert.equal(count(s.db, 'game_results'), 2);
  assert.equal(count(s.db, 'tree_events'), events);
  assert.deepEqual(bestResult(s.db, s.assignmentId), { correct: 10, total: 10, passed: true });
});

test('a failed play writes no tree event', async () => {
  const s = await published();
  const before = count(s.db, 'tree_events');
  const { replies } = await play(s, id => (['r8', 'r9', 'r10'].includes(id) ? wrongAnswer(id) : rightAnswer(id)));
  assert.equal(replies.at(-1).finished.passed, false);
  assert.equal(replies.at(-1).finished.correct, 7);
  assert.equal(count(s.db, 'tree_events'), before);
  assert.equal(getAssignment(s.db, s.assignmentId).status, 'open');
});

test('the same event id answers once', async () => {
  const s = await published();
  const playId = start(s);
  const a = { studentId: s.studentId, assignmentId: s.assignmentId, playId, roundId: 'r1', action: 'attempt', input: 1, eventId: 'same-1' };
  const first = await playAction(s.deps, a);
  const second = await playAction(s.deps, { ...a, input: 0 });
  assert.deepEqual(second, first);
  const state = JSON.parse(s.db.prepare('SELECT state FROM game_plays WHERE id = ?').get(playId).state);
  assert.equal(state.rounds.r1.attempts, 1);
  assert.deepEqual(await playAction(s.deps, { ...a, eventId: 'bad id!' }), { kind: 'refused', code: 'invalid' });
  assert.deepEqual(await playAction(s.deps, { ...a, eventId: 'e-x', roundId: 'r99' }), { kind: 'refused', code: 'invalid' });
});

test('only the student\'s own game can be played', async () => {
  const s = await published();
  const other = addStudent(s.db, s.master, { tutorId: s.tutorId, firstName: 'Other', lastName: 'Kid' });
  assert.deepEqual(startPlay(s.deps, { studentId: other, assignmentId: s.assignmentId }), { kind: 'refused', code: 'forbidden' });
  assert.deepEqual(startPlay(s.deps, { studentId: s.studentId, assignmentId: 999 }), { kind: 'refused', code: 'not-found' });
  const playId = start(s);
  assert.deepEqual(await playAction(s.deps, { studentId: other, assignmentId: s.assignmentId, playId, roundId: 'r1', action: 'attempt', input: 1, eventId: 'o1' }),
    { kind: 'refused', code: 'forbidden' });
});

test('plays are limited per day', async () => {
  const s = await published();
  for (let i = 0; i < 30; i++) start(s);
  assert.deepEqual(startPlay(s.deps, { studentId: s.studentId, assignmentId: s.assignmentId }), { kind: 'refused', code: 'rate' });
});

test('an old play is stale', async () => {
  const s = await published();
  const playId = start(s);
  const later = { ...s, deps: { ...s.deps, now: () => new Date(now.getTime() + 6 * 3_600_000 + 1) } };
  assert.deepEqual(await act(later, playId, 'r1', 'attempt', 1), { kind: 'refused', code: 'stale' });
});

test('the browser never gets answers, hints or solutions', () => {
  const json = JSON.stringify(publicRounds(quizContent()));
  for (const key of ['answer', 'hints', 'solution', 'success', 'retry']) assert.ok(!json.includes(`"${key}"`), key);
  const rounds = publicRounds(quizContent());
  assert.deepEqual(rounds[0].options, ['\\(2\\)', '\\(3\\)', '\\(4\\)']);
  assert.equal(rounds[1].kind, 'number');
});
