// The practice routes on web Request/Response: games, homework answers, the tutor's review and marking, and the jobs at startup.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSession } from '../../../../frontend/lib/server/auth/sessions.ts';
import { SESSION_COOKIE } from '../../../../frontend/lib/server/auth/cookies.ts';
import { approveVersion, ensureItem, writeVersion } from '../../../../frontend/lib/server/library/store.ts';
import { assign } from '../../../../frontend/lib/server/practice/assignments.ts';
import { createPracticeHandlers, JSON_BODY_MAX } from '../../../../frontend/lib/server/practice/handlers.ts';
import { count, now } from '../tutor/loop-fixture.mjs';
import { gameFile, quizContent, rightAnswer } from './fixtures.mjs';
import { approvedHomework, docx, fakeConverter, homeworkDraft, jpeg } from './setup.mjs';

const SITE = 'https://site.example';
const EVIL = 'https://evil.example';

function wire(s) {
  const h = createPracticeHandlers({ db: s.db, master: s.master, drive: () => s.d.api, convertHeic: fakeConverter().convert, now: () => now, siteUrl: SITE });
  const cookie = session => `${SESSION_COOKIE}=${createSession(s.db, session, session.kind === 'tutor', now).token}`;
  const payer = s.db.prepare('SELECT email FROM student_emails WHERE student_id = ?').get(s.studentId).email;
  return {
    h,
    tutorCookie: cookie({ kind: 'tutor', tutorId: s.tutorId }),
    otherCookie: cookie({ kind: 'tutor', tutorId: s.otherId }),
    familyCookie: cookie({ kind: 'family', email: payer, studentId: s.studentId }),
  };
}

const jsonPost = (path, body, headers = {}) => {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return new Request(`${SITE}${path}`, {
    method: 'POST', body: text,
    headers: { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(text)), origin: SITE, ...headers },
  });
};
const formPost = (path, fields, headers = {}) => new Request(`${SITE}${path}`, {
  method: 'POST', body: new URLSearchParams(fields), headers: { 'content-type': 'application/x-www-form-urlencoded', origin: SITE, ...headers },
});
async function multipart(path, form, headers = {}) {
  const probe = new Request(`${SITE}${path}`, { method: 'POST', body: form });
  const body = new Uint8Array(await probe.arrayBuffer());
  return new Request(`${SITE}${path}`, {
    method: 'POST', body,
    headers: { 'content-type': probe.headers.get('content-type'), 'content-length': String(body.byteLength), origin: SITE, ...headers },
  });
}
const answerForm = (question, bytes, name = 'answer.jpg') => {
  const f = new FormData();
  f.set('question', question);
  f.set('file', new File([bytes], name));
  return f;
};

async function gameSetup() {
  const s = await homeworkDraft();
  const item = ensureItem(s.db, { kind: 'game', slot: 'g:1', studentId: s.studentId, bookingId: null, reportId: null }, now);
  const v = await writeVersion({ db: s.db, drive: s.d.api, master: s.master, now }, item.id, m => gameFile({ id: m.id, version: m.version }), { savedByTutorId: null, names: null });
  approveVersion(s.db, v.id, { kind: 'system' }, now);
  return { ...s, gameId: assign(s.db, { studentId: s.studentId, versionId: v.id, reportId: null }, now) };
}

test('a family plays its own game through the routes', async () => {
  const s = await gameSetup();
  const { h, familyCookie, tutorCookie } = wire(s);
  const id = String(s.gameId);
  const started = await h.startPlay(jsonPost(`/practice/game/${id}/play`, {}, { cookie: familyCookie }), id);
  assert.equal(started.status, 200);
  assert.equal(started.headers.get('cache-control'), 'no-store');
  const { kind, playId } = await started.json();
  assert.equal(kind, 'started');
  let last;
  let ev = 0;
  for (const r of quizContent().rounds) {
    const res = await h.playAction(jsonPost(`/practice/game/${id}/action`,
      { playId, roundId: r.id, action: 'attempt', input: rightAnswer(r.id), eventId: `e${++ev}` }, { cookie: familyCookie }), id);
    assert.equal(res.status, 200);
    last = await res.json();
  }
  assert.equal(last.finished.passed, true);
  assert.equal((await h.startPlay(jsonPost(`/practice/game/${id}/play`, {}, { cookie: tutorCookie }), id)).status, 403);
  assert.equal((await h.startPlay(jsonPost('/practice/game/x/play', {}, { cookie: familyCookie }), 'x')).status, 404);
  const bad = await h.playAction(jsonPost(`/practice/game/${id}/action`, '{not json', { cookie: familyCookie }), id);
  assert.equal(bad.status, 400);
  assert.deepEqual(await bad.json(), { error: 'invalid' });
  const big = await h.playAction(jsonPost(`/practice/game/${id}/action`, { pad: 'x'.repeat(JSON_BODY_MAX) }, { cookie: familyCookie }), id);
  assert.equal(big.status, 413);
});

test('answers upload through the routes and are refused with their codes', async () => {
  const s = await approvedHomework();
  const { h, familyCookie } = wire(s);
  const id = String(s.assignmentId);
  const path = `/practice/homework/${id}/files`;
  const added = await h.addFile(await multipart(path, answerForm('q1', jpeg()), { cookie: familyCookie }), id);
  assert.equal(added.status, 200);
  const body = await added.json();
  assert.equal(body.kind, 'added');
  const wrong = await h.addFile(await multipart(path, answerForm('q1', docx(), 'answer.jpg'), { cookie: familyCookie }), id);
  assert.equal(wrong.status, 400);
  assert.deepEqual(await wrong.json(), { error: 'type' });

  const rows = count(s.db, 'answer_files');
  const huge = new Request(`${SITE}${path}`, { method: 'POST', body: 'x', headers: { 'content-length': String(17 * 1024 * 1024), origin: SITE, cookie: familyCookie } });
  assert.equal((await h.addFile(huge, id)).status, 413);
  const noLength = new Request(`${SITE}${path}`, { method: 'POST', body: 'x', headers: { origin: SITE, cookie: familyCookie } });
  noLength.headers.delete('content-length');
  assert.equal((await h.addFile(noLength, id)).status, 411);
  assert.equal(count(s.db, 'answer_files'), rows);

  const extra = await h.addFile(await multipart(path, answerForm('q2', jpeg()), { cookie: familyCookie }), id);
  const removed = await h.removeFile(jsonPost(`/practice/homework/${id}/remove`, { file: (await extra.json()).file.id }, { cookie: familyCookie }), id);
  assert.equal(removed.status, 200);
  assert.deepEqual(await removed.json(), { kind: 'removed' });

  const submitted = await h.submit(jsonPost(`/practice/homework/${id}/submit`, {}, { cookie: familyCookie }), id);
  assert.equal(submitted.status, 200);
  assert.deepEqual(await submitted.json(), { kind: 'submitted' });
  const closed = await h.addFile(await multipart(path, answerForm('q1', jpeg()), { cookie: familyCookie }), id);
  assert.equal(closed.status, 409);
  assert.deepEqual(await closed.json(), { error: 'closed' });
});

test('a cross-site post is refused', async () => {
  const s = await approvedHomework();
  const { h, familyCookie, tutorCookie } = wire(s);
  const evil = { origin: EVIL };
  const family = { ...evil, cookie: familyCookie }, tutor = { ...evil, cookie: tutorCookie };
  const id = String(s.assignmentId), item = String(s.itemId);
  const replies = [
    await h.startPlay(jsonPost('/p', {}, family), id),
    await h.playAction(jsonPost('/p', {}, family), id),
    await h.addFile(await multipart('/p', answerForm('q1', jpeg()), family), id),
    await h.removeFile(jsonPost('/p', { file: 1 }, family), id),
    await h.submit(jsonPost('/p', {}, family), id),
    await h.saveHomework(jsonPost('/p', {}, tutor), item),
    await h.dismissHomework(formPost('/p', {}, tutor), item),
    await h.saveMarks(jsonPost('/p', { marks: [] }, tutor), id),
    await h.dismissNotice(formPost('/p', { notice: '1' }, tutor)),
  ];
  assert.deepEqual(replies.map(r => r.status), Array(9).fill(403));
  assert.equal(count(s.db, 'answer_files'), 0);
});

test('the tutor saves and approves through the routes', async () => {
  const s = await homeworkDraft();
  const { h, tutorCookie, otherCookie, familyCookie } = wire(s);
  const item = String(s.itemId);
  const file = JSON.parse(new TextDecoder().decode(s.d.files.get(s.db.prepare("SELECT drive_id FROM drive_files WHERE kind = 'homework-version'").get().drive_id).bytes));
  const questions = file.questions.map(q => ({ id: q.id, prompt: q.prompt }));
  const path = `/tutor/homework/${item}/save`;
  const stale = await h.saveHomework(jsonPost(path, { baseVersion: 7, questions: [{ ...questions[0], prompt: 'פתרו \\(x+1=2\\).' }], approve: false }, { cookie: tutorCookie }), item);
  assert.equal(stale.status, 409);
  assert.deepEqual(await stale.json(), { error: 'stale' });
  assert.equal((await h.saveHomework(jsonPost(path, { baseVersion: 1, questions, approve: true }, { cookie: otherCookie }), item)).status, 403);
  assert.equal((await h.saveHomework(jsonPost(path, { baseVersion: 1, questions, approve: true }, { cookie: familyCookie }), item)).status, 403);
  const empty = await h.saveHomework(jsonPost(path, { baseVersion: 1, questions: [{ id: 'q1', prompt: '' }], approve: false }, { cookie: tutorCookie }), item);
  assert.equal(empty.status, 400);
  assert.equal((await empty.json()).kind, 'invalid');
  const ok = await h.saveHomework(jsonPost(path, { baseVersion: 1, questions, approve: true }, { cookie: tutorCookie }), item);
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.equal(body.kind, 'saved');
  assert.equal(body.approved, true);
  assert.equal(count(s.db, 'assignments'), 1);
});

test('marks save through the route', async () => {
  const s = await approvedHomework();
  const { h, familyCookie, tutorCookie } = wire(s);
  const id = String(s.assignmentId);
  await h.addFile(await multipart(`/practice/homework/${id}/files`, answerForm('q1', jpeg()), { cookie: familyCookie }), id);
  await h.submit(jsonPost(`/practice/homework/${id}/submit`, {}, { cookie: familyCookie }), id);
  const path = `/tutor/marking/${id}/save`;
  const unanswered = await h.saveMarks(jsonPost(path, { marks: [{ questionId: 'q2', mark: 'wrong', comment: '' }] }, { cookie: tutorCookie }), id);
  assert.equal(unanswered.status, 400);
  assert.deepEqual(await unanswered.json(), { kind: 'invalid', errors: [{ questionId: 'q2', code: 'unanswered' }] });
  const ok = await h.saveMarks(jsonPost(path, { marks: [{ questionId: 'q1', mark: 'correct', comment: 'יפה' }] }, { cookie: tutorCookie }), id);
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { kind: 'saved', remaining: 0 });
  assert.equal((await h.saveMarks(jsonPost(path, { marks: 'x' }, { cookie: tutorCookie }), id)).status, 400);
});

test('dismissing goes back to the dashboard', async () => {
  const s = await homeworkDraft();
  const { h, tutorCookie } = wire(s);
  const notice = Number(s.db.prepare("INSERT INTO practice_notices (slot, kind, student_id, report_id, node_key, created_at) VALUES ('n:1', 'game-dropped', ?, ?, 'alg.mid.a', ?)")
    .run(s.studentId, s.reportId, now.toISOString()).lastInsertRowid);
  const a = await h.dismissNotice(formPost('/tutor/notices/dismiss', { notice: String(notice) }, { cookie: tutorCookie }));
  assert.equal(a.status, 303);
  assert.equal(a.headers.get('location'), `${SITE}/tutor`);
  assert.ok(s.db.prepare('SELECT dismissed_at FROM practice_notices WHERE id = ?').get(notice).dismissed_at);
  const b = await h.dismissHomework(formPost(`/tutor/homework/${s.itemId}/dismiss`, {}, { cookie: tutorCookie }), String(s.itemId));
  assert.equal(b.status, 303);
  assert.equal(b.headers.get('location'), `${SITE}/tutor`);
  assert.equal(s.db.prepare('SELECT status FROM library_items WHERE id = ?').get(s.itemId).status, 'dismissed');
});

test('the practice jobs are registered', async () => {
  const { practiceJobHandlers } = await import('../../../../frontend/lib/server/practice/default-deps.ts');
  assert.deepEqual(Object.keys(practiceJobHandlers()).sort(), ['practice.game', 'report.cards', 'report.games', 'report.homework']);
  const src = readFileSync(new URL('../../../../frontend/lib/server/tutor/default-deps.ts', import.meta.url), 'utf8');
  assert.equal(src.match(/startJobRunner\(/g).length, 2);
  assert.match(src, /'report\.notes': notesUploadHandler/);
  assert.match(src, /handlers: practiceJobHandlers\(\)/);
});

const APP = new URL('../../../../frontend/app/', import.meta.url);
const ROUTES = [
  'practice/game/[assignment]/play/route.ts', 'practice/game/[assignment]/action/route.ts',
  'practice/homework/[assignment]/files/route.ts', 'practice/homework/[assignment]/remove/route.ts', 'practice/homework/[assignment]/submit/route.ts',
  'tutor/homework/[item]/save/route.ts', 'tutor/homework/[item]/dismiss/route.ts', 'tutor/marking/[assignment]/save/route.ts', 'tutor/notices/dismiss/route.ts',
];

test('the practice routes only delegate', () => {
  for (const path of ROUTES) {
    const src = readFileSync(new URL(path, APP), 'utf8');
    assert.match(src, /practiceHandlers\(\)\.\w+\(req/, path);
    assert.deepEqual([...src.matchAll(/export const (\w+)/g)].map(m => m[1]), ['POST'], path);
    assert.ok(src.trimEnd().split('\n').length <= 6, path);
  }
});

test('the proxy leaves the answer upload stream alone', () => {
  const src = readFileSync(new URL('../../../../frontend/proxy.ts', import.meta.url), 'utf8');
  const raw = src.match(/matcher:\s*\[(".*")\]/)[1];
  assert.ok(raw.includes('practice/homework/[^/]+/files$'));
  const matcher = new RegExp(`^${JSON.parse(raw)}$`);
  assert.equal(matcher.test('/practice/homework/5/files'), false);
  for (const path of ['/practice', '/practice/homework/5', '/practice/game/5']) assert.equal(matcher.test(path), true, path);
});

test('heic-convert is pinned', () => {
  const pkg = JSON.parse(readFileSync(new URL('../../../../frontend/package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.dependencies['heic-convert'], '2.1.0');
});
