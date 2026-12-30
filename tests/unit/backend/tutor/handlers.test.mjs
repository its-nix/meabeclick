// The tutor-loop routes on web Request/Response: report submit, job retry, files, the booking ZIP and the cron reminder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createTutorLoopHandlers } from '../../../../frontend/lib/server/tutor/handlers.ts';
import { createSession } from '../../../../frontend/lib/server/auth/sessions.ts';
import { SESSION_COOKIE } from '../../../../frontend/lib/server/auth/cookies.ts';
import { enqueueJob, getJob } from '../../../../frontend/lib/server/jobs/queue.ts';
import { addBooking, count, DAY, HOUR, loopDb, now } from './loop-fixture.mjs';

const SITE = 'https://site.example';
const pdfFile = () => new File([new TextEncoder().encode('%PDF-1.7\nnotes\n')], 'notes.pdf', { type: 'application/pdf' });

function setup({ mailer = null } = {}) {
  const s = loopDb();
  const bookingId = addBooking(s.db, { studentId: s.studentId, tutorId: s.tutorId, startMs: -2 * HOUR - 90 * 60_000 });
  let kicks = 0;
  const h = createTutorLoopHandlers({
    db: s.db, master: s.master, drive: () => null, mailer, now: () => now, siteUrl: SITE, cronKey: 'k', kick: () => { kicks++; },
  });
  const cookie = session => `${SESSION_COOKIE}=${createSession(s.db, session, session.kind === 'tutor', now).token}`;
  const payer = s.db.prepare('SELECT email FROM student_emails WHERE student_id = ?').get(s.studentId).email;
  return {
    ...s, h, bookingId, kicks: () => kicks,
    tutorCookie: cookie({ kind: 'tutor', tutorId: s.tutorId }),
    otherCookie: cookie({ kind: 'tutor', tutorId: s.otherId }),
    familyCookie: cookie({ kind: 'family', email: payer, studentId: s.studentId }),
  };
}

/** A multipart POST with a real Content-Length, as a browser sends it. */
async function post(path, form, headers = {}) {
  const probe = new Request(`${SITE}${path}`, { method: 'POST', body: form });
  const body = new Uint8Array(await probe.arrayBuffer());
  return new Request(`${SITE}${path}`, {
    method: 'POST', body,
    headers: { 'content-type': probe.headers.get('content-type'), 'content-length': String(body.byteLength), origin: SITE, ...headers },
  });
}

const reportForm = (over = {}) => {
  const f = new FormData();
  f.set('pdf', over.pdf ?? pdfFile());
  f.set('marks', over.marks ?? '[{"node":"alg.mid","color":"red"}]');
  f.set('note', over.note ?? 'עבדנו על משוואות');
  return f;
};

test('a filed report answers 200 and kicks the runner', async () => {
  const { h, bookingId, tutorCookie, kicks, db } = setup();
  const res = await h.submitReport(await post(`/tutor/report/${bookingId}/submit`, reportForm(), { cookie: tutorCookie }), String(bookingId));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const body = await res.json();
  assert.equal(body.kind, 'filed');
  assert.equal(typeof body.reportId, 'number');
  assert.equal(kicks(), 1);
  assert.equal(count(db, 'tree_events'), 1);
});

test('report results map to statuses', async () => {
  const { h, db, bookingId, tutorCookie, otherCookie, familyCookie, studentId, tutorId, kicks } = setup();
  const submit = async (id, form, cookie) => h.submitReport(await post(`/tutor/report/${id}/submit`, form, { cookie }), String(id));

  const invalid = await submit(bookingId, reportForm({ marks: '[{"node":"hs.four","color":"red"}]' }), tutorCookie);
  assert.equal(invalid.status, 400);
  assert.deepEqual(await invalid.json(), { kind: 'invalid', errors: ['marks'] });
  const noPdf = reportForm();
  noPdf.delete('pdf');
  assert.deepEqual(await (await submit(bookingId, noPdf, tutorCookie)).json(), { kind: 'invalid', errors: ['pdf-missing'] });

  assert.equal((await submit(bookingId, reportForm(), tutorCookie)).status, 200);
  const already = await submit(bookingId, reportForm(), tutorCookie);
  assert.equal(already.status, 409);
  assert.deepEqual(await already.json(), { kind: 'refused', code: 'already' });

  const later = addBooking(db, { studentId, tutorId, startMs: HOUR });
  assert.equal((await submit(later, reportForm(), tutorCookie)).status, 422);
  const cancelled = addBooking(db, { studentId, tutorId, startMs: -HOUR * 30, status: 'cancelled' });
  assert.equal((await submit(cancelled, reportForm(), tutorCookie)).status, 422);
  assert.equal((await submit(later, reportForm(), otherCookie)).status, 403);
  assert.equal((await submit(later, reportForm(), familyCookie)).status, 403);
  assert.equal((await submit(later, reportForm(), '')).status, 403);
  assert.equal((await submit(999, reportForm(), tutorCookie)).status, 404);
  const bad = await h.submitReport(await post('/tutor/report/x/submit', reportForm(), { cookie: tutorCookie }), 'x');
  assert.equal(bad.status, 404);
  assert.equal(kicks(), 1);
});

test('a body that is too big is refused before reading it', async () => {
  const { h, db, bookingId, tutorCookie } = setup();
  let read = false;
  const body = new ReadableStream({ pull() { read = true; throw new Error('read'); } }, { highWaterMark: 0 });
  const req = new Request(`${SITE}/tutor/report/${bookingId}/submit`, {
    method: 'POST', body, duplex: 'half',
    headers: { origin: SITE, cookie: tutorCookie, 'content-length': String(50 * 1024 * 1024), 'content-type': 'multipart/form-data; boundary=x' },
  });
  const big = await h.submitReport(req, String(bookingId));
  assert.equal(big.status, 413);
  assert.deepEqual(await big.json(), { kind: 'invalid', errors: ['pdf-size'] }); // the form shows "export it again at lower quality"
  assert.equal(read, false);
  assert.equal(count(db, 'lesson_reports'), 0);
  const noLength = new Request(`${SITE}/tutor/report/${bookingId}/submit`, {
    method: 'POST', body: new ReadableStream({ start(c) { c.close(); } }), duplex: 'half', headers: { origin: SITE, cookie: tutorCookie },
  });
  assert.equal((await h.submitReport(noLength, String(bookingId))).status, 411);
});

test('a cross-site submit is refused', async () => {
  const { h, db, bookingId, tutorCookie } = setup();
  const res = await h.submitReport(await post(`/tutor/report/${bookingId}/submit`, reportForm(), { cookie: tutorCookie, origin: 'https://evil.example' }), String(bookingId));
  assert.equal(res.status, 403);
  assert.equal(count(db, 'lesson_reports'), 0);
});

test('retrying a failed job goes back to the dashboard', async () => {
  const { h, db, studentId, tutorCookie, otherCookie, kicks } = setup();
  const id = enqueueJob(db, { kind: 'report.notes', key: 'report:1:notes', studentId, payload: {} }, now);
  db.prepare("UPDATE jobs SET state = 'failed', attempts = 8 WHERE id = ?").run(id);
  const form = () => { const f = new FormData(); f.set('job', String(id)); return f; };
  const refused = await h.retryJob(await post('/tutor/jobs/retry', form(), { cookie: otherCookie }));
  assert.equal(refused.status, 403);
  assert.equal(getJob(db, id).state, 'failed');
  const res = await h.retryJob(await post('/tutor/jobs/retry', form(), { cookie: tutorCookie }));
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), `${SITE}/tutor`);
  assert.equal(getJob(db, id).state, 'queued');
  assert.equal(kicks(), 1);
  assert.equal((await h.retryJob(await post('/tutor/jobs/retry', form(), { cookie: tutorCookie, origin: 'https://evil.example' }))).status, 403);
});

test('preparing a lesson again: own lesson, signed in, same site', async () => {
  const { h, db, studentId, tutorId, tutorCookie, otherCookie } = setup();
  const id = addBooking(db, { studentId, tutorId, startMs: DAY });
  db.prepare("INSERT INTO agent_events (key, kind, student_id, booking_id, state, created_at) VALUES (?, 'booked', ?, ?, 'failed', ?)").run(`booked:b${id}`, studentId, id, now.toISOString());
  const state = () => db.prepare('SELECT state FROM agent_events').get().state;
  const send = async (init, booking = String(id)) => h.prepareLesson(await post(`/tutor/bookings/${booking}/prepare`, new FormData(), init), booking);
  assert.equal((await send({})).status, 403);
  assert.equal((await send({ cookie: tutorCookie, origin: 'https://evil.example' })).status, 403);
  await send({ cookie: otherCookie });
  assert.equal((await send({ cookie: tutorCookie }, 'x')).status, 303);
  assert.equal(state(), 'failed');
  const res = await send({ cookie: tutorCookie });
  assert.deepEqual([res.status, res.headers.get('location'), state()], [303, `${SITE}/tutor`, 'waiting']);
});

test('files are read for the signed-in user only', async () => {
  const { h, tutorCookie } = setup();
  const get = (path, cookie) => new Request(`${SITE}${path}`, { headers: cookie ? { cookie } : {} });
  assert.equal((await h.file(get('/files/1', tutorCookie), '1')).status, 404);
  assert.equal((await h.file(get('/files/x', tutorCookie), 'x')).status, 404);
  assert.equal((await h.file(get('/files/1'), '1')).status, 404);
  assert.equal((await h.bookingFiles(get('/tutor/bookings/1/files'), '1')).status, 403);
  assert.equal((await h.bookingFiles(get('/tutor/bookings/1/files', tutorCookie), '1')).status, 404);
  assert.equal((await h.bookingFiles(get('/tutor/bookings/x/files', tutorCookie), 'x')).status, 404);
});

test('the report reminder needs the cron key', async () => {
  const sent = [];
  const { h } = setup({ mailer: { send: async m => { sent.push(m); } } });
  const cron = key => new Request(`${SITE}/cron/report-prompt`, { method: 'POST', headers: key === undefined ? {} : { 'x-cron-key': key } });
  for (const key of [undefined, 'K', '']) {
    const r = await h.reportPrompt(cron(key));
    assert.equal(r.status, 401);
    assert.deepEqual(await r.json(), { error: 'unauthorized' });
  }
  assert.equal(sent.length, 0);
  const ok = await h.reportPrompt(cron('k'));
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { considered: 1, emailed: 1, failed: 0 });
  assert.equal(sent.length, 1);

  const broken = setup({ mailer: { send: async () => { throw new Error('smtp down'); } } });
  const r = await broken.h.reportPrompt(cron('k'));
  assert.equal(r.status, 503);
  assert.deepEqual(await r.json(), { considered: 1, emailed: 0, failed: 1 });
});

test('a server with no cron key refuses every call', async () => {
  const s = loopDb();
  const h = createTutorLoopHandlers({ db: s.db, master: s.master, drive: () => null, mailer: null, now: () => now, siteUrl: SITE, cronKey: null, kick: () => {} });
  assert.equal((await h.reportPrompt(new Request(`${SITE}/cron/report-prompt`, { method: 'POST', headers: { 'x-cron-key': '' } }))).status, 401);
});

const APP = new URL('../../../../frontend/app/', import.meta.url);
const ROUTES = {
  'tutor/report/[booking]/submit/route.ts': 'POST',
  'tutor/jobs/retry/route.ts': 'POST',
  'tutor/bookings/[booking]/files/route.ts': 'GET',
  'tutor/bookings/[booking]/prepare/route.ts': 'POST',
  'files/[id]/route.ts': 'GET',
  'cron/report-prompt/route.ts': 'POST',
};

test('the routes only delegate', () => {
  for (const [path, method] of Object.entries(ROUTES)) {
    const src = readFileSync(new URL(path, APP), 'utf8');
    assert.match(src, /tutorLoopHandlers\(\)\.\w+\(req/, path);
    assert.ok(src.trim().split('\n').length <= 6, path);
    const exported = [...src.matchAll(/export const (\w+)/g)].map(m => m[1]);
    assert.deepEqual(exported, [method], path);
  }
});

test('the proxy leaves the report upload stream alone', () => {
  const src = readFileSync(new URL('../../../../frontend/proxy.ts', import.meta.url), 'utf8');
  assert.ok(src.match(/matcher:\s*\[(.*)\]/)[1].includes('tutor/report/[^/]+/submit$'));
});

test('file responses keep their own sandbox policy: the proxy skips them', () => {
  const src = readFileSync(new URL('../../../../frontend/proxy.ts', import.meta.url), 'utf8');
  const matcher = new RegExp(`^${JSON.parse(src.match(/matcher:\s*\[(".*")\]/)[1])}$`);
  for (const path of ['/files/12', '/tutor/bookings/5/files']) assert.equal(matcher.test(path), false, path);
  for (const path of ['/tutor', '/tutor/report/5', '/tutor/bookings/5', '/book']) assert.equal(matcher.test(path), true, path);
});

test('the job runner starts with the app, and the old API runtime is gone', () => {
  const src = readFileSync(new URL('../../../../frontend/instrumentation.ts', import.meta.url), 'utf8');
  const start = src.indexOf('startDefaultJobRunner');
  assert.ok(start > 0);
  assert.doesNotMatch(src, /MEABECLICK_NEXT_API_ENTRY|api-runtime/);
  assert.ok(src.indexOf('NEXT_RUNTIME') < start);
  assert.match(src, /MEABECLICK_JOBS/);
});
