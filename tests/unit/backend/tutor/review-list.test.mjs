// The dashboard's review list: failed background work and files changed in Drive, for the tutor who can act on them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canRetryJob, JOB_FAILED_TEXT, reviewList } from '../../../../frontend/lib/server/review/list.ts';
import { enqueueJob } from '../../../../frontend/lib/server/jobs/queue.ts';
import { REPORT_JOB_KINDS } from '../../../../frontend/lib/server/reports/file.ts';
import { NOW } from '../helpers.mjs';
import { addBooking, addStudent, HOUR, iso, loopDb, now } from './loop-fixture.mjs';

const failed = (db, kind, key, studentId, at = NOW) => {
  const id = enqueueJob(db, { kind, key, studentId, payload: {} }, now);
  db.prepare("UPDATE jobs SET state = 'failed', attempts = 8, updated_at = ? WHERE id = ?").run(at, id);
  return id;
};

const fileWithIssue = (db, { name, studentId, kind = 'lesson-notes', problem = 'changed', at = NOW }) => {
  db.prepare("INSERT OR IGNORE INTO drive_folders (key, drive_id, name, created_at) VALUES ('root', 'root-id', 'MeaBeclick', ?)").run(NOW);
  const fileId = Number(db.prepare(`INSERT INTO drive_files (drive_id, folder_key, name, kind, mime_type, size, sha256, student_id, created_at)
    VALUES (?, 'root', ?, ?, 'application/pdf', 1, 'h', ?, ?)`).run(`g-${name}`, name, kind, studentId, NOW).lastInsertRowid);
  db.prepare('INSERT INTO drive_issues (file_id, problem, found_at) VALUES (?, ?, ?)').run(fileId, problem, at);
  return fileId;
};

test('a failed job shows to its student\'s tutor and the owner', () => {
  const { db, tutor, other, owner, studentId } = loopDb();
  const id = failed(db, 'report.notes', 'report:1:notes', studentId);
  enqueueJob(db, { kind: 'report.games', key: 'report:1:games', studentId, payload: {} }, now);
  const expected = {
    kind: 'job-failed', jobId: id, jobKind: 'report.notes', studentId, studentName: 'Test Student',
    text: 'הדף מהשיעור לא נשמר ב־Drive. הדיווח והסימונים במפה כן נשמרו.', at: NOW,
  };
  assert.deepEqual(reviewList(db, tutor), [expected]);
  assert.deepEqual(reviewList(db, owner), [expected]);
  assert.deepEqual(reviewList(db, other), []);
});

test('every report job kind has its own text', () => {
  for (const kind of REPORT_JOB_KINDS) assert.ok(Object.hasOwn(JOB_FAILED_TEXT, kind), kind);
  assert.equal(JOB_FAILED_TEXT['report.games'], 'משחקי התרגול מהשיעור לא נוצרו.');
  assert.equal(JOB_FAILED_TEXT['report.homework'], 'טיוטת שיעורי הבית מהשיעור לא נוצרה.');
  const { db, owner } = loopDb();
  failed(db, 'something.else', 'x', null);
  assert.equal(reviewList(db, owner)[0].text, 'פעולה ברקע לא הושלמה.');
});

test('a file issue shows once, until the file reads clean', () => {
  const { db, tutor, other, studentId } = loopDb();
  const fileId = fileWithIssue(db, { name: 'lesson-notes.pdf', studentId });
  const items = reviewList(db, tutor);
  assert.equal(items.length, 1);
  assert.deepEqual(items[0], {
    kind: 'file-issue', fileId, problem: 'changed', fileName: 'lesson-notes.pdf', studentName: 'Test Student',
    text: 'הקובץ \u2068lesson-notes.pdf\u2069 שונה ב־Drive מחוץ לאתר, ולכן אנחנו לא מציגים אותו.', at: NOW,
  });
  assert.deepEqual(reviewList(db, other), []);
  db.prepare('UPDATE drive_issues SET resolved_at = ? WHERE file_id = ?').run(NOW, fileId);
  assert.deepEqual(reviewList(db, tutor), []);
});

test('a missing file has its own line', () => {
  const { db, tutor, studentId } = loopDb();
  fileWithIssue(db, { name: 'a.pdf', studentId, problem: 'missing' });
  assert.equal(reviewList(db, tutor)[0].text, 'הקובץ \u2068a.pdf\u2069 נמחק מ־Drive, ולכן אנחנו לא מציגים אותו.');
});

test('library and backup issues go to the owner only', () => {
  const { db, tutor, owner } = loopDb();
  fileWithIssue(db, { name: 'game.json', studentId: null, kind: 'game-version' });
  fileWithIssue(db, { name: 'backup.db', studentId: null, kind: 'backup', at: iso(1000) });
  failed(db, 'backup.upload', 'backup:1', null);
  assert.deepEqual(reviewList(db, tutor), []);
  const items = reviewList(db, owner);
  assert.equal(items.length, 3);
  assert.equal(items[0].fileName, 'backup.db', 'newest first');
  assert.ok(items.every(i => i.studentName === null));
});

test('the list is newest first across kinds', () => {
  const { db, tutor, studentId } = loopDb();
  const old = failed(db, 'report.notes', 'a', studentId, iso(-2000));
  fileWithIssue(db, { name: 'mid.pdf', studentId, at: iso(-1000) });
  const fresh = failed(db, 'report.games', 'b', studentId, iso(0));
  assert.deepEqual(reviewList(db, tutor).map(i => i.jobId ?? i.fileName), [fresh, 'mid.pdf', old]);
});

test('only the student\'s tutor or the owner can retry', () => {
  const { db, master, tutor, other, owner, studentId, otherId } = loopDb();
  const id = failed(db, 'report.notes', 'report:1:notes', studentId);
  assert.equal(canRetryJob(db, tutor, id), true);
  assert.equal(canRetryJob(db, owner, id), true);
  assert.equal(canRetryJob(db, other, id), false);
  const queued = enqueueJob(db, { kind: 'report.notes', key: 'report:2:notes', studentId, payload: {} }, now);
  assert.equal(canRetryJob(db, tutor, queued), false);
  assert.equal(canRetryJob(db, tutor, 999), false);
  const library = failed(db, 'x', 'lib', null);
  assert.equal(canRetryJob(db, tutor, library), false);
  assert.equal(canRetryJob(db, owner, library), true);
  const theirs = failed(db, 'report.notes', 'theirs', addStudent(db, master, { tutorId: otherId }));
  assert.equal(canRetryJob(db, other, theirs), true);
  assert.equal(canRetryJob(db, tutor, theirs), false);
});

test('a failed job shows to, and can be retried by, the tutor who taught the lesson', () => {
  const { db, other, studentId, otherId } = loopDb();
  const id = failed(db, 'report.notes', 'report:1:notes', studentId);
  assert.equal(reviewList(db, other).length, 0);
  assert.equal(canRetryJob(db, other, id), false);
  addBooking(db, { studentId, tutorId: otherId, startMs: -HOUR });
  assert.deepEqual(reviewList(db, other).map(i => i.jobId), [id]);
  assert.equal(canRetryJob(db, other, id), true);
});

test('an empty list is empty', () => {
  const { db, tutor, owner } = loopDb();
  assert.deepEqual(reviewList(db, tutor), []);
  assert.deepEqual(reviewList(db, owner), []);
});
