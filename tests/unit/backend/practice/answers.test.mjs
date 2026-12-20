// The student's answers: photos or PDFs per question, stored in their own Drive folder, until they submit.
import test from 'node:test';
import assert from 'node:assert/strict';
import { approveVersion, ensureItem, writeVersion } from '../../../../frontend/lib/server/library/store.ts';
import {
  addAnswerFile, ANSWER_MAX_BYTES, answerFiles, homeworkPageView, removeAnswerFile, submitHomework,
} from '../../../../frontend/lib/server/practice/answers.ts';
import { assign } from '../../../../frontend/lib/server/practice/assignments.ts';
import { addStudent, count, now } from '../tutor/loop-fixture.mjs';
import { gameFile } from './fixtures.mjs';
import { approvedHomework, docx, fakeConverter, heic, jpeg, pdfBytes } from './setup.mjs';

async function setup() {
  const s = await approvedHomework();
  const conv = fakeConverter();
  const deps = { ...s.deps, convertHeic: conv.convert };
  const add = (bytes, questionId = 'q1', studentId = s.studentId, assignmentId = s.assignmentId, d = deps) =>
    addAnswerFile(d, { studentId, assignmentId, questionId, bytes });
  return { ...s, conv, deps, add, uploadsNow: () => s.d.calls.filter(c => c.op === 'upload').length };
}

test('a photo is stored in the student\'s answers folder', async () => {
  const s = await setup();
  const r = await s.add(jpeg());
  assert.equal(r.kind, 'added');
  const row = s.db.prepare('SELECT * FROM drive_files WHERE id = ?').get(r.file.fileId);
  const code = s.db.prepare('SELECT id FROM library_items').get();
  assert.equal(row.kind, 'answer-file');
  assert.equal(row.folder_key, `students/s${s.studentId}/homework-answers/hw-${String(code.id).padStart(6, '0')}`);
  assert.equal(row.name, 'q1-1.jpg');
  assert.equal(row.mime_type, 'image/jpeg');
  assert.equal(row.student_id, s.studentId);
  assert.deepEqual({ ...r.file, id: 0 }, { id: 0, questionId: 'q1', seq: 1, fileId: row.id, name: 'q1-1.jpg', mimeType: 'image/jpeg' });
  const pdf = await s.add(pdfBytes(), 'q2');
  assert.equal(pdf.file.name, 'q2-1.pdf');
  assert.equal(pdf.file.mimeType, 'application/pdf');
});

test('submitting while a photo is still uploading waits for it and keeps it', async () => {
  const s = await setup();
  let finish;
  const slow = { ...s.deps, convertHeic: bytes => new Promise(r => { finish = () => r(s.conv.convert(bytes)); }) };
  const upload = s.add(heic(), 'q1', s.studentId, s.assignmentId, slow);
  await new Promise(r => setImmediate(r));
  const submit = submitHomework(s.deps, { studentId: s.studentId, assignmentId: s.assignmentId });
  await new Promise(r => setTimeout(r, 5));
  finish();
  assert.equal((await upload).kind, 'added');
  assert.equal(await submit, 'submitted');
  assert.equal(answerFiles(s.db, s.assignmentId).length, 1);
});

test('a HEIC photo that becomes too large a JPEG is refused', async () => {
  const s = await setup();
  const big = { ...s.deps, convertHeic: async () => jpeg(ANSWER_MAX_BYTES + 1) };
  const before = s.uploadsNow();
  assert.deepEqual(await s.add(heic(), 'q1', s.studentId, s.assignmentId, big), { kind: 'refused', code: 'size' });
  assert.equal(s.uploadsNow(), before);
});

test('a HEIC photo is stored as JPEG', async () => {
  const s = await setup();
  await s.add(jpeg());
  const r = await s.add(heic());
  assert.equal(r.file.name, 'q1-2.jpg');
  assert.equal(r.file.mimeType, 'image/jpeg');
  assert.equal(s.conv.calls, 1);
  s.conv.fail = true;
  const before = s.uploadsNow();
  assert.deepEqual(await s.add(heic()), { kind: 'refused', code: 'heic' });
  assert.equal(s.uploadsNow(), before);
  s.conv.fail = false;
  const notJpeg = { ...s.deps, convertHeic: async () => new Uint8Array([1, 2, 3]) };
  assert.deepEqual(await s.add(heic(), 'q1', s.studentId, s.assignmentId, notJpeg), { kind: 'refused', code: 'heic' });
});

test('a file that is not an image or a PDF is refused', async () => {
  const s = await setup();
  const before = s.uploadsNow();
  assert.deepEqual(await s.add(docx()), { kind: 'refused', code: 'type' });
  assert.deepEqual(await s.add(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])), { kind: 'refused', code: 'type' });
  assert.deepEqual(await s.add(new Uint8Array(0)), { kind: 'refused', code: 'empty' });
  assert.deepEqual(await s.add(jpeg(ANSWER_MAX_BYTES + 1)), { kind: 'refused', code: 'size' });
  assert.equal(s.uploadsNow(), before);
  assert.equal(count(s.db, 'answer_files'), 0);
});

test('at most five files per question', async () => {
  const s = await setup();
  const added = [];
  for (let i = 0; i < 5; i++) added.push(await s.add(jpeg()));
  assert.deepEqual(await s.add(jpeg()), { kind: 'refused', code: 'count' });
  assert.equal(await removeAnswerFile(s.deps, { studentId: s.studentId, assignmentId: s.assignmentId, answerFileId: added[2].file.id }), 'removed');
  const fileRow = s.db.prepare('SELECT trashed_at FROM drive_files WHERE id = ?').get(added[2].file.fileId);
  assert.ok(fileRow.trashed_at);
  const next = await s.add(jpeg());
  assert.equal(next.file.name, 'q1-6.jpg');
  assert.deepEqual(answerFiles(s.db, s.assignmentId).map(f => f.seq), [1, 2, 4, 5, 6]);
  assert.equal(await removeAnswerFile(s.deps, { studentId: s.studentId, assignmentId: s.assignmentId, answerFileId: added[2].file.id }), 'not-found');
});

test('only the student\'s own open homework takes files', async () => {
  const s = await setup();
  const other = addStudent(s.db, s.master, { tutorId: s.tutorId, firstName: 'Other', lastName: 'Kid' });
  assert.deepEqual(await s.add(jpeg(), 'q1', other), { kind: 'refused', code: 'forbidden' });
  assert.deepEqual(await s.add(jpeg(), 'q9'), { kind: 'refused', code: 'question' });
  const item = ensureItem(s.db, { kind: 'game', slot: 'g:1', studentId: s.studentId, bookingId: null, reportId: null }, now);
  const v = await writeVersion({ db: s.db, drive: s.d.api, master: s.master, now }, item.id, m => gameFile({ id: m.id, version: m.version }), { savedByTutorId: null, names: null });
  approveVersion(s.db, v.id, { kind: 'system' }, now);
  const game = assign(s.db, { studentId: s.studentId, versionId: v.id, reportId: null }, now);
  assert.deepEqual(await s.add(jpeg(), 'q1', s.studentId, game), { kind: 'refused', code: 'not-found' });
  assert.deepEqual(await s.add(jpeg(), 'q1', s.studentId, 999), { kind: 'refused', code: 'not-found' });
  const kept = await s.add(jpeg());
  assert.equal(await removeAnswerFile(s.deps, { studentId: other, assignmentId: s.assignmentId, answerFileId: kept.file.id }), 'forbidden');
  assert.equal(await submitHomework(s.deps, { studentId: s.studentId, assignmentId: s.assignmentId }), 'submitted');
  assert.deepEqual(await s.add(jpeg()), { kind: 'refused', code: 'closed' });
  assert.equal(await removeAnswerFile(s.deps, { studentId: s.studentId, assignmentId: s.assignmentId, answerFileId: kept.file.id }), 'closed');
});

test('without Drive the student is told to try again', async () => {
  const s = await setup();
  assert.deepEqual(await s.add(jpeg(), 'q1', s.studentId, s.assignmentId, { ...s.deps, drive: () => null }), { kind: 'refused', code: 'drive' });
  s.d.fail.upload = 'network';
  assert.deepEqual(await s.add(jpeg()), { kind: 'refused', code: 'drive' });
  assert.equal(count(s.db, 'answer_files'), 0);
});

test('uploads are limited per day', async () => {
  const s = await setup();
  const insert = s.db.prepare('INSERT INTO rate_events (key, at) VALUES (?, ?)');
  for (let i = 0; i < 99; i++) insert.run(`answer:${s.studentId}`, now.toISOString());
  assert.equal((await s.add(jpeg())).kind, 'added');
  assert.deepEqual(await s.add(jpeg()), { kind: 'refused', code: 'rate' });
});

test('submitting needs at least one file and locks the homework', async () => {
  const s = await setup();
  assert.equal(await submitHomework(s.deps, { studentId: s.studentId, assignmentId: s.assignmentId }), 'empty');
  await s.add(jpeg());
  assert.equal(await submitHomework(s.deps, { studentId: s.studentId, assignmentId: s.assignmentId }), 'submitted');
  const a = s.db.prepare('SELECT * FROM assignments WHERE id = ?').get(s.assignmentId);
  assert.equal(a.status, 'submitted');
  assert.equal(a.submitted_at, now.toISOString());
  assert.equal(await submitHomework(s.deps, { studentId: s.studentId, assignmentId: s.assignmentId }), 'closed');
  assert.equal(await submitHomework(s.deps, { studentId: s.studentId + 100, assignmentId: s.assignmentId }), 'forbidden');
});

test('the page shows questions and their files, never another student\'s', async () => {
  const s = await setup();
  const f = await s.add(jpeg());
  const v = await homeworkPageView(s.deps, s.studentId, s.assignmentId);
  assert.equal(v.status, 'open');
  assert.equal(v.title, 'משוואות ופישוט');
  assert.ok(v.lessonStart);
  assert.deepEqual(v.questions.map(q => [q.id, q.number, q.prompt, q.mark]), s.homework.questions.map((q, i) => [q.id, i + 1, q.prompt, null]));
  assert.deepEqual(v.questions[0].files.map(x => x.id), [f.file.id]);
  assert.deepEqual(v.questions[1].files, []);
  const other = addStudent(s.db, s.master, { tutorId: s.tutorId, firstName: 'Other', lastName: 'Kid' });
  assert.equal(await homeworkPageView(s.deps, other, s.assignmentId), 'forbidden');
  assert.equal(await homeworkPageView({ ...s.deps, drive: () => null }, s.studentId, s.assignmentId), 'drive');
});
