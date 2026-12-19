// The tutor marks each answered question; each mark recolors the question's skills on the student's tree.
import test from 'node:test';
import assert from 'node:assert/strict';
import { addAnswerFile, homeworkPageView, submitHomework } from '../../../../frontend/lib/server/practice/answers.ts';
import { latestMarks, markingView, parseHomeworkMarks, saveMarks } from '../../../../frontend/lib/server/practice/marking.ts';
import { readStudentTree } from '../../../../frontend/lib/server/tree-store.ts';
import { count } from '../tutor/loop-fixture.mjs';
import { homeworkAnswer } from './fakes.mjs';
import { approvedHomework, fakeConverter, jpeg } from './setup.mjs';

/** Questions q1–q3 test alg.mid.a, alg.base.a and alg.base.b; files on `answered`, then submitted (unless open). */
async function setup({ answered = ['q1', 'q2', 'q3'], submit = true } = {}) {
  const s = await approvedHomework({ answer: homeworkAnswer(h => { h.questions[2].skills = ['alg.base.b']; }) });
  const deps = { ...s.deps, convertHeic: fakeConverter().convert };
  for (const q of answered) assert.equal((await addAnswerFile(deps, { studentId: s.studentId, assignmentId: s.assignmentId, questionId: q, bytes: jpeg() })).kind, 'added');
  if (submit) assert.equal(await submitHomework(deps, { studentId: s.studentId, assignmentId: s.assignmentId }), 'submitted');
  const mark = (marks, tutor = s.tutor) => saveMarks(deps, { tutor, assignmentId: s.assignmentId, marks: marks.map(([questionId, m, comment = '']) => ({ questionId, mark: m, comment })) });
  const events = ref => s.db.prepare("SELECT * FROM tree_events WHERE source = 'homework' AND ref = ? ORDER BY id").all(ref);
  return { ...s, deps, mark, events, status: () => s.db.prepare('SELECT status, marked_at FROM assignments WHERE id = ?').get(s.assignmentId) };
}

test('marks recolor the tree: correct green, partly yellow, wrong red', async () => {
  const s = await setup();
  assert.deepEqual(await s.mark([['q1', 'correct'], ['q2', 'wrong'], ['q3', 'partly', 'כמעט']]), { kind: 'saved', remaining: 0 });
  const tree = readStudentTree(s.db, s.studentId, s.master);
  assert.equal(tree.computed.skills['alg.mid.a'].color, 'green');
  assert.equal(tree.computed.skills['alg.base.a'].color, 'red');
  assert.equal(tree.computed.skills['alg.base.b'].color, 'yellow');
  for (const [q, skill] of [['q1', 'alg.mid.a'], ['q2', 'alg.base.a'], ['q3', 'alg.base.b']]) {
    const [e] = s.events(`homework:${s.assignmentId}:${q}`);
    assert.deepEqual([e.node_key, e.actor_tutor_id], [skill, s.tutorId]);
    assert.equal(tree.computed.skills[skill].cause.eventId, e.id);
  }
});

test('the homework is marked when every answered question has a mark', async () => {
  const s = await setup();
  assert.deepEqual(await s.mark([['q1', 'correct']]), { kind: 'saved', remaining: 2 });
  assert.equal(s.status().status, 'submitted');
  assert.deepEqual(await s.mark([['q2', 'correct'], ['q3', 'wrong']]), { kind: 'saved', remaining: 0 });
  assert.equal(s.status().status, 'marked');
  assert.ok(s.status().marked_at);
  assert.deepEqual([...latestMarks(s.db, s.assignmentId).keys()].sort(), ['q1', 'q2', 'q3']);
});

test('an unanswered question cannot be marked', async () => {
  const s = await setup({ answered: ['q1', 'q2'] });
  assert.deepEqual(await s.mark([['q3', 'correct']]), { kind: 'invalid', errors: [{ questionId: 'q3', code: 'unanswered' }] });
  assert.deepEqual(await s.mark([['q9', 'correct']]), { kind: 'invalid', errors: [{ questionId: 'q9', code: 'unknown-question' }] });
  assert.equal(count(s.db, 'homework_marks'), 0);
  assert.deepEqual(await s.mark([['q1', 'correct'], ['q2', 'partly']]), { kind: 'saved', remaining: 0 });
  assert.equal(s.status().status, 'marked');
});

test('changing a mark writes a new event; a comment change alone does not', async () => {
  const s = await setup();
  const ref = `homework:${s.assignmentId}:q1`;
  await s.mark([['q1', 'correct']]);
  await s.mark([['q1', 'wrong']]);
  assert.equal(s.events(ref).length, 2);
  const rows = count(s.db, 'homework_marks');
  await s.mark([['q1', 'wrong', 'בדקו שוב את החישוב']]);
  assert.equal(count(s.db, 'homework_marks'), rows + 1);
  assert.equal(s.events(ref).length, 2);
  await s.mark([['q1', 'wrong', 'בדקו שוב את החישוב']]);
  assert.equal(count(s.db, 'homework_marks'), rows + 1);
  assert.deepEqual(latestMarks(s.db, s.assignmentId).get('q1'), { questionId: 'q1', mark: 'wrong', comment: 'בדקו שוב את החישוב' });
});

test('only the student\'s tutor or the owner can mark, and only submitted homework', async () => {
  const s = await setup();
  assert.deepEqual(await s.mark([['q1', 'correct']], s.other), { kind: 'refused', code: 'forbidden' });
  assert.equal(await markingView(s.deps, s.other, s.assignmentId), 'forbidden');
  assert.deepEqual(await s.mark([['q1', 'correct']], s.owner), { kind: 'saved', remaining: 2 });
  const open = await setup({ submit: false });
  assert.deepEqual(await open.mark([['q1', 'correct']]), { kind: 'refused', code: 'not-submitted' });
});

test('a comment longer than 500 characters is refused', async () => {
  const s = await setup();
  assert.deepEqual(await s.mark([['q1', 'correct', 'א'.repeat(501)]]), { kind: 'invalid', errors: [{ questionId: 'q1', code: 'comment' }] });
  assert.deepEqual(await s.mark([['q1', 'correct', `  ${'א'.repeat(500)}  `]]), { kind: 'saved', remaining: 2 });
  assert.equal(latestMarks(s.db, s.assignmentId).get('q1').comment.length, 500);
});

test('the student sees marks only once the homework is marked', async () => {
  const s = await setup();
  await s.mark([['q1', 'correct', 'יפה']]);
  const before = await homeworkPageView(s.deps, s.studentId, s.assignmentId);
  assert.deepEqual(before.questions.map(q => q.mark), [null, null, null]);
  await s.mark([['q2', 'wrong'], ['q3', 'partly', 'חסר צעד']]);
  const after = await homeworkPageView(s.deps, s.studentId, s.assignmentId);
  assert.deepEqual(after.questions.map(q => q.mark), [{ mark: 'correct', comment: 'יפה' }, { mark: 'wrong', comment: '' }, { mark: 'partly', comment: 'חסר צעד' }]);
});

test('the marking view lists questions, files and marks', async () => {
  const s = await setup({ answered: ['q1', 'q2'] });
  await s.mark([['q1', 'partly']]);
  const v = await markingView(s.deps, s.tutor, s.assignmentId);
  assert.equal(v.studentName, 'Test Student');
  assert.equal(v.status, 'submitted');
  assert.ok(v.submittedAt);
  assert.deepEqual(v.questions.map(q => [q.id, q.number, q.files.length, q.mark?.mark ?? null]), [['q1', 1, 1, 'partly'], ['q2', 2, 1, null], ['q3', 3, 0, null]]);
  assert.equal(await markingView(s.deps, s.tutor, 999), 'not-found');
});

test('a marks body is parsed strictly', () => {
  assert.deepEqual(parseHomeworkMarks({ marks: [{ questionId: 'q1', mark: 'correct', comment: 'x' }] }), [{ questionId: 'q1', mark: 'correct', comment: 'x' }]);
  assert.deepEqual(parseHomeworkMarks({ marks: [{ questionId: 'q1', mark: 'wrong' }] }), [{ questionId: 'q1', mark: 'wrong', comment: '' }]);
  for (const bad of [null, {}, { marks: [{ questionId: 'q1', mark: 'great' }] }, { marks: [{ questionId: 'q1', mark: 'correct' }, { questionId: 'q1', mark: 'wrong' }] },
    { marks: [{ questionId: 'q1', mark: 'correct', comment: 3 }] }]) assert.equal(parseHomeworkMarks(bad), null, JSON.stringify(bad));
});
