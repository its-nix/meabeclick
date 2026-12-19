// The tutor's review of a homework draft: every save is a new version, and the student sees the approved one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { dismissHomework, homeworkReviewView, parseHomeworkEdit, saveHomework } from '../../../../frontend/lib/server/practice/review.ts';
import { count } from '../tutor/loop-fixture.mjs';
import { homeworkDraft, uploads } from './setup.mjs';

const prompts = { q1: 'פתרו את המשוואה \\(2x+3=11\\).', q2: 'פשטו את הביטוי \\(3a+2a\\).', q3: 'פתרו \\(x+4=9\\) והסבירו כל צעד.' };
const edit = (baseVersion, questions, approve = false) => ({ baseVersion, questions: questions.map(([id, prompt]) => ({ id, prompt: prompt ?? prompts[id] })), approve });
const save = (s, e, tutor = s.tutor) => saveHomework(s.deps, { tutor, itemId: s.itemId, edit: e });
const versions = s => s.db.prepare('SELECT * FROM library_versions ORDER BY version').all();
const fileOf = (s, v) => JSON.parse(new TextDecoder().decode(s.d.files.get(s.db.prepare('SELECT drive_id FROM drive_files WHERE id = ?').get(v.file_id).drive_id).bytes));

test('the tutor reads the draft with its skills', async () => {
  const s = await homeworkDraft();
  const v = await homeworkReviewView(s.deps, s.tutor, s.itemId);
  assert.equal(v.version, 1);
  assert.equal(v.approved, false);
  assert.equal(v.status, 'active');
  assert.equal(v.studentName, 'Test Student');
  assert.equal(v.title, 'משוואות ופישוט');
  assert.ok(v.lessonStart);
  assert.deepEqual(v.questions.map(q => [q.id, q.number]), [['q1', 1], ['q2', 2], ['q3', 3]]);
  assert.deepEqual(v.questions[0].skills, [{ key: 'alg.mid.a', title: 'alg.mid.a' }]);
});

test('an edit writes a new version and leaves the old one', async () => {
  const s = await homeworkDraft();
  const r = await save(s, edit(1, [['q1', 'פתרו את המשוואה \\(2x+5=11\\).'], ['q3']]));
  assert.deepEqual(r, { kind: 'saved', version: 2, approved: false });
  const [v1, v2] = versions(s);
  const f2 = fileOf(s, v2);
  assert.deepEqual(f2.questions, [
    { id: 'q1', prompt: 'פתרו את המשוואה \\(2x+5=11\\).', skills: ['alg.mid.a'] },
    { id: 'q3', prompt: prompts.q3, skills: ['alg.mid.a', 'alg.base.a'] },
  ]);
  assert.equal(f2.version, 2);
  assert.equal(v2.saved_by_tutor_id, s.tutorId);
  assert.equal(v2.question_count, 2);
  const old = s.db.prepare('SELECT * FROM drive_files WHERE id = ?').get(v1.file_id);
  assert.equal(old.name, 'homework.v1.json');
  assert.equal(old.trashed_at, null);
  assert.equal(s.d.files.get(old.drive_id).trashed, false);
});

test('approving publishes exactly that version to the student', async () => {
  const s = await homeworkDraft();
  const r = await save(s, edit(1, [['q1'], ['q2', 'פשטו \\(4a+a\\).']], true));
  assert.deepEqual(r, { kind: 'saved', version: 2, approved: true });
  const v2 = versions(s)[1];
  assert.equal(v2.approved_by_tutor_id, s.tutorId);
  assert.ok(v2.approved_at);
  const a = s.db.prepare('SELECT * FROM assignments').all();
  assert.equal(a.length, 1);
  assert.deepEqual([a[0].student_id, a[0].version_id, a[0].status, a[0].report_id], [s.studentId, v2.id, 'open', s.reportId]);
});

test('approving twice writes once', async () => {
  const s = await homeworkDraft();
  const e = edit(1, [['q1'], ['q2', 'פשטו \\(4a+a\\).']], true);
  await save(s, e);
  const before = uploads(s.d);
  assert.deepEqual(await save(s, e), { kind: 'saved', version: 2, approved: true });
  assert.equal(uploads(s.d), before);
  assert.equal(count(s.db, 'library_versions'), 2);
  assert.equal(count(s.db, 'assignments'), 1);
  const plain = await homeworkDraft();
  assert.deepEqual(await save(plain, edit(1, [['q1'], ['q2'], ['q3']], true)), { kind: 'saved', version: 1, approved: true });
  assert.equal(count(plain.db, 'library_versions'), 1);
});

test('the student always sees the approved version, not a later draft', async () => {
  const s = await homeworkDraft();
  await save(s, edit(1, [['q1'], ['q2'], ['q3']], true));
  const before = uploads(s.d);
  assert.deepEqual(await save(s, edit(1, [['q1', 'שאלה חדשה \\(x\\).'], ['q2'], ['q3']])), { kind: 'refused', code: 'approved' });
  assert.equal(uploads(s.d), before);
  const a = s.db.prepare('SELECT v.version FROM assignments a JOIN library_versions v ON v.id = a.version_id').all();
  assert.deepEqual(a.map(x => x.version), [1]);
});

test('two approvals sent at the same moment publish one version', async () => {
  const s = await homeworkDraft();
  const e = edit(1, [['q1'], ['q2', 'פשטו \\(4a+a\\).']], true);
  const results = await Promise.all([save(s, e), save(s, e)]);
  assert.deepEqual(results, [{ kind: 'saved', version: 2, approved: true }, { kind: 'saved', version: 2, approved: true }]);
  assert.equal(count(s.db, 'library_versions'), 2);
  assert.equal(count(s.db, 'assignments'), 1);
});

test('two saves from one page sent together: the second is stale', async () => {
  const s = await homeworkDraft();
  const results = await Promise.all([save(s, edit(1, [['q1', 'שאלה \\(y\\).'], ['q2'], ['q3']])), save(s, edit(1, [['q1', 'שאלה אחרת \\(z\\).'], ['q2'], ['q3']]))]);
  assert.deepEqual(results, [{ kind: 'saved', version: 2, approved: false }, { kind: 'refused', code: 'stale' }]);
  assert.equal(count(s.db, 'library_versions'), 2);
});

test('a save from a stale page is refused and writes nothing', async () => {
  const s = await homeworkDraft();
  await save(s, edit(1, [['q1', 'שאלה \\(y\\).'], ['q2'], ['q3']]));
  const before = uploads(s.d);
  assert.deepEqual(await save(s, edit(1, [['q1', 'שאלה אחרת \\(z\\).'], ['q2'], ['q3']])), { kind: 'refused', code: 'stale' });
  assert.equal(uploads(s.d), before);
});

test('edits that break the homework are refused', async () => {
  const s = await homeworkDraft();
  const before = uploads(s.d);
  const invalid = async (e, errors) => assert.deepEqual(await save(s, e), { kind: 'invalid', errors });
  await invalid(edit(1, [['q1', '  '], ['q2'], ['q3']]), [{ questionId: 'q1', code: 'empty' }]);
  await invalid(edit(1, [['q1', 'פתרו $x$'], ['q2'], ['q3']]), [{ questionId: 'q1', code: 'math' }]);
  await invalid(edit(1, []), [{ questionId: null, code: 'none' }]);
  await invalid(edit(1, [['q1'], ['q9', 'שאלה']]), [{ questionId: 'q9', code: 'unknown-question' }]);
  await invalid(edit(1, [['q3'], ['q1']]), [{ questionId: 'q1', code: 'unknown-question' }]);
  await invalid(edit(1, [['q1', 'א'.repeat(1501)], ['q2'], ['q3']]), [{ questionId: 'q1', code: 'long' }]);
  assert.equal(uploads(s.d), before);
});

test('an edit naming the student is refused with the question', async () => {
  const s = await homeworkDraft();
  assert.deepEqual(await save(s, edit(1, [['q1'], ['q2', 'Test Student פותר'], ['q3']])), { kind: 'invalid', errors: [{ questionId: 'q2', code: 'personal' }] });
});

test('only the student\'s tutor or the owner can review', async () => {
  const s = await homeworkDraft();
  assert.equal(await homeworkReviewView(s.deps, s.other, s.itemId), 'forbidden');
  assert.deepEqual(await save(s, edit(1, [['q1'], ['q2']]), s.other), { kind: 'refused', code: 'forbidden' });
  assert.equal(dismissHomework(s.db, s.other, s.itemId), false);
  assert.equal((await homeworkReviewView(s.deps, s.owner, s.itemId)).version, 1);
  assert.equal(await homeworkReviewView(s.deps, s.tutor, 999), 'not-found');
  assert.equal(await homeworkReviewView({ ...s.deps, drive: () => null }, s.tutor, s.itemId), 'drive');
});

test('a dismissed draft leaves the list', async () => {
  const s = await homeworkDraft();
  assert.equal(dismissHomework(s.db, s.tutor, s.itemId), true);
  assert.equal(s.db.prepare('SELECT status FROM library_items WHERE id = ?').get(s.itemId).status, 'dismissed');
  assert.deepEqual(await save(s, edit(1, [['q1']])), { kind: 'refused', code: 'dismissed' });
  const approved = await homeworkDraft();
  await save(approved, edit(1, [['q1'], ['q2'], ['q3']], true));
  assert.equal(dismissHomework(approved.db, approved.tutor, approved.itemId), false);
});

test('a changed file cannot be edited', async () => {
  const s = await homeworkDraft();
  const f = s.db.prepare("SELECT drive_id FROM drive_files WHERE kind = 'homework-version'").get();
  s.d.files.get(f.drive_id).bytes = new TextEncoder().encode('{}');
  assert.equal(await homeworkReviewView(s.deps, s.tutor, s.itemId), 'unreadable');
  assert.deepEqual(await save(s, edit(1, [['q1']])), { kind: 'refused', code: 'unreadable' });
});

test('an edit body is parsed strictly', () => {
  assert.deepEqual(parseHomeworkEdit({ baseVersion: 2, questions: [{ id: 'q1', prompt: 'x' }], approve: true }),
    { baseVersion: 2, questions: [{ id: 'q1', prompt: 'x' }], approve: true });
  for (const bad of [null, 'x', { baseVersion: 0, questions: [], approve: false }, { baseVersion: 1, questions: [{ id: 1, prompt: 'x' }], approve: false },
    { baseVersion: 1, questions: [], approve: 'yes' }, { baseVersion: 1, questions: Array.from({ length: 9 }, (_, i) => ({ id: `q${i + 1}`, prompt: 'x' })), approve: false }]) {
    assert.equal(parseHomeworkEdit(bad), null, JSON.stringify(bad));
  }
});
