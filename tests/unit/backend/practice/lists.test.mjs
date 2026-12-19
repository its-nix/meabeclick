// What the practice adds to the tutor's review list, and the student's own list of games and homework.
import test from 'node:test';
import assert from 'node:assert/strict';
import { approveVersion, ensureItem, setItemStatus, writeVersion } from '../../../../frontend/lib/server/library/store.ts';
import { addAnswerFile, submitHomework } from '../../../../frontend/lib/server/practice/answers.ts';
import { assign } from '../../../../frontend/lib/server/practice/assignments.ts';
import { practiceFor } from '../../../../frontend/lib/server/practice/list.ts';
import { saveMarks } from '../../../../frontend/lib/server/practice/marking.ts';
import { playAction, startPlay } from '../../../../frontend/lib/server/practice/play.ts';
import { dismissHomework, saveHomework } from '../../../../frontend/lib/server/practice/review.ts';
import { dismissNotice, JOB_FAILED_TEXT, reviewList } from '../../../../frontend/lib/server/review/list.ts';
import { addStudent, DAY, now } from '../tutor/loop-fixture.mjs';
import { gameFile, quizContent, rightAnswer, wrongAnswer } from './fixtures.mjs';
import { approvedHomework, fakeConverter, homeworkDraft, jpeg } from './setup.mjs';

const ofKind = (items, kind) => items.filter(i => i.kind === kind);
const approveAsIs = async s => {
  const file = JSON.parse(new TextDecoder().decode(s.d.files.get(s.db.prepare("SELECT drive_id FROM drive_files WHERE kind = 'homework-version'").get().drive_id).bytes));
  return saveHomework(s.deps, { tutor: s.tutor, itemId: s.itemId, edit: { baseVersion: 1, questions: file.questions.map(q => ({ id: q.id, prompt: q.prompt })), approve: true } });
};
async function gameFor(s, studentId, at) {
  const item = ensureItem(s.db, { kind: 'game', slot: `g:${studentId}:${at.getTime()}`, studentId, bookingId: null, reportId: null }, at);
  const v = await writeVersion({ db: s.db, drive: s.d.api, master: s.master, now: at }, item.id, m => gameFile({ id: m.id, version: m.version }), { savedByTutorId: null, names: null });
  approveVersion(s.db, v.id, { kind: 'system' }, at);
  return { itemId: item.id, assignmentId: assign(s.db, { studentId, versionId: v.id, reportId: null }, at) };
}

test('homework waiting for approval shows to its student\'s tutor', async () => {
  const s = await homeworkDraft();
  const expected = [{
    kind: 'homework-approval', itemId: s.itemId, studentId: s.studentId, studentName: 'Test Student', title: 'משוואות ופישוט', questionCount: 3,
    text: 'שיעורי בית מחכים לאישור: \u2068Test Student\u2069, 3 שאלות.', at: now.toISOString(),
  }];
  assert.deepEqual(ofKind(reviewList(s.db, s.tutor), 'homework-approval'), expected);
  assert.deepEqual(ofKind(reviewList(s.db, s.owner), 'homework-approval'), expected);
  assert.deepEqual(ofKind(reviewList(s.db, s.other), 'homework-approval'), []);
  await approveAsIs(s);
  assert.deepEqual(ofKind(reviewList(s.db, s.tutor), 'homework-approval'), []);
  const d = await homeworkDraft();
  dismissHomework(d.db, d.tutor, d.itemId);
  assert.deepEqual(ofKind(reviewList(d.db, d.tutor), 'homework-approval'), []);
});

test('submitted homework shows as answers to mark until marked', async () => {
  const s = await approvedHomework();
  const deps = { ...s.deps, convertHeic: fakeConverter().convert };
  await addAnswerFile(deps, { studentId: s.studentId, assignmentId: s.assignmentId, questionId: 'q1', bytes: jpeg() });
  assert.deepEqual(ofKind(reviewList(s.db, s.tutor), 'answers-to-mark'), []);
  await submitHomework(deps, { studentId: s.studentId, assignmentId: s.assignmentId });
  const expected = [{
    kind: 'answers-to-mark', assignmentId: s.assignmentId, studentId: s.studentId, studentName: 'Test Student', title: 'משוואות ופישוט',
    text: 'שיעורי בית הוגשו לבדיקה: \u2068Test Student\u2069.', at: now.toISOString(),
  }];
  assert.deepEqual(ofKind(reviewList(s.db, s.tutor), 'answers-to-mark'), expected);
  assert.deepEqual(ofKind(reviewList(s.db, s.owner), 'answers-to-mark'), expected);
  assert.deepEqual(ofKind(reviewList(s.db, s.other), 'answers-to-mark'), []);
  await saveMarks(deps, { tutor: s.tutor, assignmentId: s.assignmentId, marks: [{ questionId: 'q1', mark: 'correct', comment: '' }] });
  assert.deepEqual(ofKind(reviewList(s.db, s.tutor), 'answers-to-mark'), []);
});

test('a dropped game or homework shows until dismissed', async () => {
  const s = await homeworkDraft();
  const ins = s.db.prepare('INSERT INTO practice_notices (slot, kind, student_id, report_id, node_key, created_at) VALUES (?, ?, ?, ?, ?, ?)');
  const game = Number(ins.run('report:1:game:alg.mid.a', 'game-dropped', s.studentId, s.reportId, 'alg.mid.a', now.toISOString()).lastInsertRowid);
  const hw = Number(ins.run('report:1:homework', 'homework-dropped', s.studentId, s.reportId, null, now.toISOString()).lastInsertRowid);
  const items = ofKind(reviewList(s.db, s.tutor), 'practice-dropped');
  assert.deepEqual(items.map(i => [i.noticeId, i.what, i.studentName]).sort(), [[game, 'game', 'Test Student'], [hw, 'homework', 'Test Student']]);
  assert.equal(items.find(i => i.noticeId === game).text, 'משחק תרגול בשביל \u2068Test Student\u2069 לא פורסם, כי התוכן שנוצר לא עבר את הבדיקה. המשפחה לא ראתה אותו.');
  assert.equal(items.find(i => i.noticeId === hw).text, 'טיוטת שיעורי הבית בשביל \u2068Test Student\u2069 לא נוצרה, כי התוכן שנוצר לא עבר את הבדיקה. המשפחה לא ראתה אותה.');
  assert.deepEqual(ofKind(reviewList(s.db, s.other), 'practice-dropped'), []);
  assert.equal(dismissNotice(s.db, s.other, game, now), false);
  assert.equal(dismissNotice(s.db, s.tutor, game, now), true);
  assert.equal(dismissNotice(s.db, s.tutor, game, now), false);
  assert.deepEqual(ofKind(reviewList(s.db, s.tutor), 'practice-dropped').map(i => i.noticeId), [hw]);
  const row = s.db.prepare('SELECT dismissed_by, dismissed_at FROM practice_notices WHERE id = ?').get(game);
  assert.deepEqual([row.dismissed_by, row.dismissed_at], [s.tutorId, now.toISOString()]);
  assert.equal(dismissNotice(s.db, s.owner, hw, now), true);
});

test('a changed library file of a tutor\'s student shows to that tutor', async () => {
  const s = await homeworkDraft();
  const f = s.db.prepare("SELECT id, drive_id, name FROM drive_files WHERE kind = 'homework-version'").get();
  s.db.prepare("INSERT INTO drive_issues (file_id, problem, found_at) VALUES (?, 'changed', ?)").run(f.id, now.toISOString());
  const issue = ofKind(reviewList(s.db, s.tutor), 'file-issue');
  assert.deepEqual(issue.map(i => [i.fileId, i.problem, i.fileName, i.studentName]), [[f.id, 'changed', 'homework.v1.json', 'Test Student']]);
  assert.equal(ofKind(reviewList(s.db, s.owner), 'file-issue').length, 1);
  assert.equal(ofKind(reviewList(s.db, s.other), 'file-issue').length, 0);
});

test('practice.game failures have their own text', () => {
  assert.equal(JOB_FAILED_TEXT['practice.game'], 'משחק תרגול מהשיעור לא נוצר.');
});

test('the practice list shows the student\'s games and homework, newest first', async () => {
  const s = await approvedHomework();
  const yesterday = new Date(now.getTime() - DAY);
  const gameId = (await gameFor(s, s.studentId, yesterday)).assignmentId;
  const otherId = addStudent(s.db, s.master, { tutorId: s.tutorId, firstName: 'Other', lastName: 'Kid' });
  await gameFor(s, otherId, now);
  const dismissed = await gameFor(s, s.studentId, new Date(now.getTime() - 1000));
  setItemStatus(s.db, dismissed.itemId, 'dismissed');
  const draft = ensureItem(s.db, { kind: 'game', slot: 'draft', studentId: s.studentId, bookingId: null, reportId: null }, now);
  await writeVersion({ db: s.db, drive: s.d.api, master: s.master, now }, draft.id, m => gameFile({ id: m.id, version: m.version }), { savedByTutorId: null, names: null });
  const list = practiceFor(s.db, s.studentId);
  assert.deepEqual(list.map(e => [e.assignmentId, e.kind, e.status, e.best]), [[s.assignmentId, 'homework', 'open', null], [gameId, 'game', 'open', null]]);
  assert.equal(list[1].title, quizContent().title);
  assert.equal(list[0].title, 'משוואות ופישוט');
  const deps = { db: s.db, master: s.master, drive: () => s.d.api, now: () => now };
  const { playId } = startPlay(deps, { studentId: s.studentId, assignmentId: gameId });
  let ev = 0;
  for (const r of quizContent().rounds) {
    await playAction(deps, { studentId: s.studentId, assignmentId: gameId, playId, roundId: r.id, action: 'attempt',
      input: ['r9', 'r10'].includes(r.id) ? wrongAnswer(r.id) : rightAnswer(r.id), eventId: `e${++ev}` });
  }
  const game = practiceFor(s.db, s.studentId).find(e => e.assignmentId === gameId);
  assert.deepEqual(game.best, { correct: 8, total: 10, passed: true });
  assert.equal(game.status, 'passed');
});
