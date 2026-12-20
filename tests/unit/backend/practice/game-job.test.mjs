// The game jobs: a filed report plans one game per chosen skill, and each is generated, checked and published.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ModelError } from '../../../../frontend/lib/server/ai/engine.ts';
import { setUpRoot } from '../../../../frontend/lib/server/drive/folders.ts';
import { jobsByKey } from '../../../../frontend/lib/server/jobs/queue.ts';
import { runDueJobs } from '../../../../frontend/lib/server/jobs/runner.ts';
import { practiceGameHandler, reportGamesHandler } from '../../../../frontend/lib/server/practice/game-job.ts';
import { fileReport } from '../../../../frontend/lib/server/reports/file.ts';
import { fixture } from '../tree-fixture.mjs';
import { fakeDrive } from '../drive-fake.mjs';
import { addBooking, addStudent, count, HOUR, loopDb, now } from '../tutor/loop-fixture.mjs';
import { fakeModel, gameAnswer } from './fakes.mjs';

const pdf = Buffer.from('%PDF-1.7\nlesson page\n');

/** A grade-8 student "Dana Levi" with one filed report. Only alg.mid.a is basic, so alg.mid red makes one game. */
async function setup({ answers = [gameAnswer()], marks = [{ node: 'alg.mid', color: 'red' }], driveOn = true, onlyMid = true } = {}) {
  const master = fixture();
  if (onlyMid) for (const s of master.topics.find(t => t.key === 'alg.base').skills) s.basic = false;
  const s = loopDb({ master });
  const studentId = addStudent(s.db, master, { tutorId: s.tutorId, firstName: 'Dana', lastName: 'Levi' });
  const d = fakeDrive();
  await setUpRoot(s.db, d.api, now);
  const bookingId = addBooking(s.db, { studentId, tutorId: s.tutorId, startMs: -HOUR });
  const r = fileReport({ db: s.db, master, now: () => now }, { tutor: s.tutor, bookingId, pdf, note: 'Dana did well', marks });
  assert.equal(r.kind, 'filed');
  const model = fakeModel(answers);
  const clock = { t: now };
  const pd = { master, drive: () => (driveOn ? d.api : null), model };
  const deps = { db: s.db, now: () => clock.t, log: () => {}, handlers: { 'report.games': reportGamesHandler(pd), 'practice.game': practiceGameHandler(pd) } };
  const gameJobs = () => jobsByKey(s.db, `report:${r.reportId}:game:`);
  const past = () => { clock.t = new Date(Math.max(...gameJobs().map(j => Date.parse(j.runAfter))) + 1); };
  return { ...s, master, studentId, d, model, deps, reportId: r.reportId, gameJobs, past, run: () => runDueJobs(deps) };
}
const assignments = s => s.db.prepare("SELECT * FROM assignments WHERE student_id = ? AND status = 'open'").all(s.studentId);

test('the planning job queues one game job per skill', async () => {
  const s = await setup({ onlyMid: false, answers: [new ModelError('engine-quota', 'later')] });
  await s.run();
  const jobs = s.gameJobs();
  assert.deepEqual(jobs.map(j => j.key), ['alg.mid.a', 'alg.base.a', 'alg.base.b'].map(k => `report:${s.reportId}:game:${k}`));
  assert.equal(jobs[0].kind, 'practice.game');
  assert.equal(jobs[0].studentId, s.studentId);
  assert.deepEqual(jobs[0].payload, { reportId: s.reportId, skillKey: 'alg.mid.a' });
});

test('a generated game is published to the student without approval', async () => {
  const s = await setup();
  await s.run();
  const [a] = assignments(s);
  assert.equal(assignments(s).length, 1);
  const v = s.db.prepare('SELECT * FROM library_versions WHERE id = ?').get(a.version_id);
  assert.equal(v.version, 1);
  assert.equal(v.approved_by_system, 1);
  assert.equal(v.approved_by_tutor_id, null);
  assert.equal(a.report_id, s.reportId);
  const item = s.db.prepare('SELECT * FROM library_items WHERE id = ?').get(v.item_id);
  assert.equal(item.kind, 'game');
  assert.equal(item.made_for_student_id, s.studentId);
  assert.ok(s.db.prepare('SELECT content FROM game_copies WHERE sha256 = ?').get(v.sha256));
  assert.equal(s.gameJobs()[0].state, 'done');
  assert.equal(s.model.calls.length, 1);
  const prompt = s.model.calls[0].prompt;
  assert.ok(prompt.includes('כיתה ח׳'));
  assert.ok(prompt.includes('alg.mid.a'));
  for (const word of ['Dana', 'Levi', 'did well']) assert.ok(!prompt.includes(word), word);
  assert.equal(s.model.calls[0].timeoutMs, 160_000);
  const tags = JSON.parse(v.tags);
  assert.deepEqual(tags, { topics: ['alg.mid'], skills: ['alg.mid.a'], grade: 8, levels: [], difficulty: 2, kind: 'quiz' });
});

test('invalid content is retried, then dropped with a notice', async () => {
  const once = await setup({ answers: [gameAnswer(c => { c.rounds[0].check.answer = 7; }), gameAnswer()] });
  await once.run();
  assert.equal(assignments(once).length, 1);
  assert.equal(once.model.calls.length, 2);
  assert.ok(once.model.calls[1].prompt.includes('The previous answer was refused'));
  assert.ok(!once.model.calls[0].prompt.includes('The previous answer was refused'));

  const bad = await setup({ answers: [gameAnswer(c => { c.rounds[0].check.answer = 7; })] });
  await bad.run();
  assert.equal(bad.model.calls.length, 3);
  assert.equal(assignments(bad).length, 0);
  assert.equal(bad.db.prepare('SELECT status FROM library_items').get().status, 'dropped');
  const notices = bad.db.prepare('SELECT * FROM practice_notices').all();
  assert.equal(notices.length, 1);
  assert.equal(notices[0].kind, 'game-dropped');
  assert.equal(notices[0].node_key, 'alg.mid.a');
  assert.equal(notices[0].student_id, bad.studentId);
  assert.equal(bad.gameJobs()[0].state, 'done');
});

test('content naming the student is never saved', async () => {
  const s = await setup({ answers: [gameAnswer(c => { c.rounds[0].prompt = 'Dana Levi קנתה 3 עטים. כמה זה \\(1+2\\)?'; })] });
  await s.run();
  assert.equal(s.d.calls.filter(c => c.op === 'upload' && c.name === 'game.v1.json').length, 0);
  assert.equal(count(s.db, 'library_versions'), 0);
  assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM practice_notices WHERE kind = 'game-dropped'").get().n, 1);
  assert.equal(s.model.calls.length, 3);
  for (const c of s.model.calls.slice(1)) assert.ok(c.prompt.includes('Use no names at all'));
});

test('a model outage retries the job and publishes nothing', async () => {
  const s = await setup({ answers: [new ModelError('engine-quota', 'usage limit')] });
  await s.run();
  const [job] = s.gameJobs();
  assert.equal(job.state, 'queued');
  assert.equal(job.lastError, 'engine-quota');
  assert.equal(count(s.db, 'library_versions'), 0);
  assert.equal(count(s.db, 'practice_notices'), 0);
});

test('without Drive nothing is generated', async () => {
  const s = await setup({ driveOn: false });
  await s.run();
  assert.equal(s.gameJobs()[0].lastError, 'drive-unavailable');
  assert.equal(s.model.calls.length, 0);
});

test('a retry after a crash does not publish a second game', async () => {
  const s = await setup();
  s.db.exec("CREATE TRIGGER crash BEFORE INSERT ON assignments BEGIN SELECT RAISE(ABORT, 'crash'); END;");
  await s.run();
  assert.equal(s.gameJobs()[0].state, 'queued');
  assert.equal(count(s.db, 'assignments'), 0);
  assert.equal(s.db.prepare('SELECT approved_at FROM library_versions').get().approved_at, null);
  s.db.exec('DROP TRIGGER crash');
  s.past();
  await s.run();
  assert.equal(s.model.calls.length, 1);
  assert.equal(count(s.db, 'library_versions'), 1);
  assert.equal(count(s.db, 'assignments'), 1);
  assert.equal(s.gameJobs()[0].state, 'done');
  s.past();
  await practiceGameHandler({ master: s.master, drive: () => s.d.api, model: s.model })(s.gameJobs()[0], { db: s.db, now: () => now });
  assert.equal(count(s.db, 'assignments'), 1);
  assert.equal(s.model.calls.length, 1);
});
