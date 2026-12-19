// The homework job: one draft per report, saved for the tutor's review and never shown to the student by itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ModelError } from '../../../../frontend/lib/server/ai/engine.ts';
import { setUpRoot } from '../../../../frontend/lib/server/drive/folders.ts';
import { jobsByKey } from '../../../../frontend/lib/server/jobs/queue.ts';
import { runDueJobs } from '../../../../frontend/lib/server/jobs/runner.ts';
import { reportHomeworkHandler } from '../../../../frontend/lib/server/practice/homework-job.ts';
import { fileReport } from '../../../../frontend/lib/server/reports/file.ts';
import { fakeDrive } from '../drive-fake.mjs';
import { addBooking, addStudent, count, HOUR, loopDb, now } from '../tutor/loop-fixture.mjs';
import { fakeModel, homeworkAnswer } from './fakes.mjs';

const pdf = Buffer.from('%PDF-1.7\nlesson page\n');

async function setup({ answers = [homeworkAnswer()], marks = [{ node: 'alg.mid', color: 'red' }, { node: 'alg.base.a', color: 'yellow' }], driveOn = true } = {}) {
  const s = loopDb();
  const studentId = addStudent(s.db, s.master, { tutorId: s.tutorId, firstName: 'Dana', lastName: 'Levi' });
  const d = fakeDrive();
  await setUpRoot(s.db, d.api, now);
  const bookingId = addBooking(s.db, { studentId, tutorId: s.tutorId, startMs: -HOUR });
  const r = fileReport({ db: s.db, master: s.master, now: () => now }, { tutor: s.tutor, bookingId, pdf, note: '', marks });
  assert.equal(r.kind, 'filed');
  const model = fakeModel(answers);
  const handler = reportHomeworkHandler({ master: s.master, drive: () => (driveOn ? d.api : null), model });
  const deps = { db: s.db, now: () => now, log: () => {}, handlers: { 'report.homework': handler } };
  const job = () => jobsByKey(s.db, `report:${r.reportId}:homework`)[0];
  return { ...s, studentId, d, model, deps, handler, job, reportId: r.reportId, run: () => runDueJobs(deps) };
}

test('a homework draft is saved for review, not shown to the student', async () => {
  const s = await setup();
  await s.run();
  assert.equal(s.job().state, 'done');
  const files = s.db.prepare("SELECT * FROM drive_files WHERE kind = 'homework-version'").all();
  assert.equal(files.length, 1);
  assert.equal(files[0].name, 'homework.v1.json');
  assert.match(files[0].folder_key, /^library\/homework\/hw-\d{6}$/);
  const v = s.db.prepare('SELECT * FROM library_versions').get();
  assert.equal(v.approved_at, null);
  assert.equal(v.saved_by_tutor_id, null);
  assert.equal(v.title, 'משוואות ופישוט');
  assert.equal(v.question_count, 3);
  assert.equal(count(s.db, 'assignments'), 0);
  const file = JSON.parse(new TextDecoder().decode(s.d.files.get(files[0].drive_id).bytes));
  assert.deepEqual(file.questions.map(q => q.id), ['q1', 'q2', 'q3']);
  assert.deepEqual(file.tags, { topics: ['alg.mid', 'alg.base'], skills: ['alg.mid.a', 'alg.base.a'], grade: 8, levels: [], difficulty: 2 });
  const item = s.db.prepare('SELECT * FROM library_items').get();
  assert.deepEqual([item.kind, item.made_for_student_id, item.made_for_report_id], ['homework', s.studentId, s.reportId]);
  const prompt = s.model.calls[0].prompt;
  assert.ok(prompt.indexOf('- alg.mid.a: alg.mid.a, in alg.mid') >= 0);
  assert.ok(prompt.indexOf('- alg.mid.a: alg.mid.a, in alg.mid') < prompt.indexOf('- alg.base.a: alg.base.a, in alg.base'));
  for (const word of ['Dana', 'Levi']) assert.ok(!prompt.includes(word), word);
});

test('questions may only test the lesson\'s skills', async () => {
  const s = await setup({ answers: [homeworkAnswer(h => { h.questions[1].skills = ['geo.only.a']; }), homeworkAnswer()] });
  await s.run();
  assert.equal(s.model.calls.length, 2);
  assert.ok(s.model.calls[1].prompt.includes('question 2 uses a skill that is not in the list'));
  assert.equal(count(s.db, 'library_versions'), 1);
});

test('invalid homework three times is dropped with a notice', async () => {
  const s = await setup({ answers: [homeworkAnswer(h => { h.questions[0].prompt = 'פתרו $x$'; })] });
  await s.run();
  assert.equal(s.model.calls.length, 3);
  assert.equal(count(s.db, 'library_versions'), 0);
  assert.equal(s.db.prepare('SELECT status FROM library_items').get().status, 'dropped');
  const n = s.db.prepare('SELECT * FROM practice_notices').all();
  assert.deepEqual(n.map(x => [x.kind, x.slot, x.student_id]), [['homework-dropped', `report:${s.reportId}:homework`, s.studentId]]);
  assert.equal(s.job().state, 'done');
});

test('a report with no marks makes no homework', async () => {
  const s = await setup({ marks: [] });
  await s.run();
  assert.equal(s.model.calls.length, 0);
  assert.equal(count(s.db, 'library_items'), 0);
  assert.equal(s.job().state, 'done');
});

test('a second run does not make a second draft', async () => {
  const s = await setup();
  const job = s.job();
  await s.handler(job, { db: s.db, now: () => now });
  await s.handler(job, { db: s.db, now: () => now });
  assert.equal(count(s.db, 'library_items'), 1);
  assert.equal(count(s.db, 'library_versions'), 1);
  assert.equal(s.model.calls.length, 1);
});

test('a model outage retries the job and publishes nothing', async () => {
  const s = await setup({ answers: [new ModelError('engine-quota', 'usage limit')] });
  await s.run();
  assert.equal(s.job().state, 'queued');
  assert.equal(s.job().lastError, 'engine-quota');
  assert.equal(count(s.db, 'library_versions'), 0);
});

test('without Drive the homework waits', async () => {
  const s = await setup({ driveOn: false });
  await s.run();
  assert.equal(s.job().lastError, 'drive-unavailable');
  assert.equal(s.model.calls.length, 0);
});
