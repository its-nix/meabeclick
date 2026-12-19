// The lesson-notes upload job: the PDF moves from the database to the lesson's Drive folder, and is never lost.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setUpRoot } from '../../../../frontend/lib/server/drive/folders.ts';
import { sha256Hex } from '../../../../frontend/lib/server/drive/files.ts';
import { getJob, jobsByKey, MAX_ATTEMPTS, retryJob } from '../../../../frontend/lib/server/jobs/queue.ts';
import { runDueJobs } from '../../../../frontend/lib/server/jobs/runner.ts';
import { fileReport } from '../../../../frontend/lib/server/reports/file.ts';
import { notesUploadHandler } from '../../../../frontend/lib/server/reports/notes-job.ts';
import { israelDay } from '../../../../frontend/lib/shared/dates.ts';
import { fakeDrive } from '../drive-fake.mjs';
import { addBooking, count, HOUR, loopDb, now } from './loop-fixture.mjs';

const pdf = Buffer.from('%PDF-1.7\nlesson page\n');

async function setup() {
  const s = loopDb();
  const d = fakeDrive();
  await setUpRoot(s.db, d.api, now);
  const bookingId = addBooking(s.db, { studentId: s.studentId, tutorId: s.tutorId, startMs: -HOUR });
  const r = fileReport({ db: s.db, master: s.master, now: () => now }, { tutor: s.tutor, bookingId, pdf, note: '', marks: [] });
  assert.equal(r.kind, 'filed');
  const clock = { t: now };
  let driveOn = true;
  const deps = {
    db: s.db, now: () => clock.t, log: () => {},
    handlers: { 'report.notes': notesUploadHandler({ drive: () => (driveOn ? d.api : null) }) },
  };
  const job = () => jobsByKey(s.db, `report:${r.reportId}:notes`)[0];
  const pastRunAfter = () => { clock.t = new Date(Date.parse(job().runAfter) + 1); };
  const report = () => s.db.prepare('SELECT * FROM lesson_reports WHERE id = ?').get(r.reportId);
  const uploads = () => s.db.prepare('SELECT bytes FROM report_uploads WHERE report_id = ?').get(r.reportId);
  return { ...s, d, bookingId, reportId: r.reportId, deps, job, pastRunAfter, report, uploads, setDrive: on => { driveOn = on; } };
}

test('the PDF lands in the lesson folder and leaves the database', async () => {
  const { db, d, deps, studentId, bookingId, report, uploads, job, setDrive } = await setup();
  setDrive(true);
  assert.deepEqual(await runDueJobs(deps), { ran: 1, failed: 0 });
  const file = db.prepare("SELECT * FROM drive_files WHERE kind = 'lesson-notes'").get();
  assert.equal(file.name, 'lesson-notes.pdf');
  assert.equal(file.mime_type, 'application/pdf');
  assert.equal(file.folder_key, `students/s${studentId}/lessons/b${bookingId}`);
  assert.equal(file.sha256, sha256Hex(pdf));
  assert.equal(file.student_id, studentId);
  assert.equal(report().notes_file_id, file.id);
  assert.equal(uploads(), undefined);
  assert.equal(job().state, 'done');
  const lesson = db.prepare('SELECT name FROM drive_folders WHERE key = ?').get(`students/s${studentId}/lessons/b${bookingId}`);
  assert.equal(lesson.name, `${israelDay(new Date(now.getTime() - HOUR).toISOString())} b${bookingId}`);
  assert.deepEqual(d.files.get(file.drive_id).bytes, new Uint8Array(pdf));
});

test('without Drive the notes wait and nothing is lost', async () => {
  const { db, d, deps, job, pastRunAfter, uploads, report, setDrive } = await setup();
  setDrive(false);
  await runDueJobs(deps);
  assert.equal(job().state, 'queued');
  assert.equal(job().lastError, 'drive-unavailable');
  assert.deepEqual(Buffer.from(uploads().bytes), pdf);
  for (let i = 2; i <= MAX_ATTEMPTS; i++) {
    pastRunAfter();
    await runDueJobs(deps);
  }
  assert.equal(job().state, 'failed');
  assert.equal(job().attempts, MAX_ATTEMPTS);
  assert.deepEqual(Buffer.from(uploads().bytes), pdf);
  assert.equal(report().notes_file_id, null);

  assert.equal(retryJob(db, job().id, deps.now()), true);
  setDrive(true);
  assert.deepEqual(await runDueJobs(deps), { ran: 1, failed: 0 });
  assert.notEqual(report().notes_file_id, null);
  assert.equal(uploads(), undefined);
  assert.equal(d.calls.filter(c => c.op === 'upload').length, 1);
});

test('a failed upload is retried', async () => {
  const { d, deps, job, pastRunAfter, report } = await setup();
  d.fail.upload = 'network';
  await runDueJobs(deps);
  assert.equal(job().state, 'queued');
  assert.equal(job().lastError, 'drive:network');
  assert.equal(report().notes_file_id, null);
  assert.deepEqual(await runDueJobs(deps), { ran: 0, failed: 0 }, 'not due before its backoff');
  pastRunAfter();
  assert.deepEqual(await runDueJobs(deps), { ran: 1, failed: 0 });
  assert.notEqual(report().notes_file_id, null);
  assert.equal(count(deps.db, 'drive_files'), 1);
});

test('a retry after a crash reuses the uploaded file', async () => {
  const { db, d, deps, job, pastRunAfter, report, uploads } = await setup();
  db.exec("CREATE TRIGGER boom BEFORE DELETE ON report_uploads BEGIN SELECT RAISE(ABORT, 'crash'); END");
  await runDueJobs(deps);
  assert.equal(job().state, 'queued');
  assert.equal(report().notes_file_id, null, 'the final transaction rolled back');
  assert.ok(uploads(), 'the bytes are still there');
  const first = db.prepare("SELECT id FROM drive_files WHERE kind = 'lesson-notes'").get().id;
  db.exec('DROP TRIGGER boom');
  pastRunAfter();
  await runDueJobs(deps);
  assert.equal(d.calls.filter(c => c.op === 'upload').length, 1);
  assert.equal(report().notes_file_id, first);
  assert.equal(uploads(), undefined);
  assert.equal(getJob(db, job().id).state, 'done');
});

test('a report already stored is done at once', async () => {
  const { d, deps, db, job } = await setup();
  await runDueJobs(deps);
  db.prepare("UPDATE jobs SET state = 'queued', attempts = 0 WHERE id = ?").run(job().id);
  await runDueJobs(deps);
  assert.equal(job().state, 'done');
  assert.equal(d.calls.filter(c => c.op === 'upload').length, 1);
});
