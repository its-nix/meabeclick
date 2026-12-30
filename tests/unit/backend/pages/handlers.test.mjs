// The pages' POST routes: claim, add an email, settle, override, calendar save and retry. Web Request/Response only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPageHandlers } from '../../../../frontend/lib/server/pages/handlers.ts';
import { createSession } from '../../../../frontend/lib/server/auth/sessions.ts';
import { SESSION_COOKIE } from '../../../../frontend/lib/server/auth/cookies.ts';
import { addStudentEmail } from '../../../../frontend/lib/server/accounts.ts';
import { markCalendar } from '../../../../frontend/lib/server/booking/store.ts';
import { setTutorCalendar } from '../../../../frontend/lib/server/booking/tutor-calendar.ts';
import { addBooking, count, DAY, HOUR, iso, loopDb, now } from '../tutor/loop-fixture.mjs';

const SITE = 'https://site.example';

function setup() {
  const s = loopDb();
  addStudentEmail(s.db, s.studentId, 'kid@example.com', iso(0));
  const bookingId = addBooking(s.db, { studentId: s.studentId, tutorId: s.tutorId, startMs: -HOUR });
  const chargeId = Number(s.db.prepare("INSERT INTO charges (booking_id, student_id, amount_agorot, status, created_at, updated_at) VALUES (?, ?, 21500, 'owed', ?, ?)")
    .run(bookingId, s.studentId, iso(0), iso(0)).lastInsertRowid);
  const calls = [];
  const calendar = { insert: async (calendarId, event) => { calls.push({ calendarId, event }); return `ev${calls.length}`; } };
  const cancels = [];
  const calendarCancel = async (calendarId, eventId) => { cancels.push([calendarId, eventId]); };
  const h = createPageHandlers({ db: s.db, master: s.master, now: () => now, siteUrl: SITE, calendar, calendarCancel });
  const cookie = session => `${SESSION_COOKIE}=${createSession(s.db, session, session.kind === 'tutor', now).token}`;
  const payer = s.db.prepare('SELECT email FROM student_emails WHERE student_id = ? AND is_payer = 1').get(s.studentId).email;
  return {
    ...s, h, bookingId, chargeId, calls, cancels,
    tutorCookie: cookie({ kind: 'tutor', tutorId: s.tutorId }),
    otherCookie: cookie({ kind: 'tutor', tutorId: s.otherId }),
    ownerCookie: cookie({ kind: 'tutor', tutorId: s.ownerId }),
    payerCookie: cookie({ kind: 'family', email: payer, studentId: s.studentId }),
    kidCookie: cookie({ kind: 'family', email: 'kid@example.com', studentId: s.studentId }),
  };
}

const form = (path, fields, headers = {}) => new Request(`${SITE}${path}`, {
  method: 'POST', body: new URLSearchParams(fields),
  headers: { 'content-type': 'application/x-www-form-urlencoded', origin: SITE, ...headers },
});
const jsonPost = (path, body, headers = {}) => new Request(`${SITE}${path}`, {
  method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body),
  headers: { 'content-type': 'application/json', origin: SITE, ...headers },
});
const where = res => res.headers.get('location');
const charge = (s, id = s.chargeId) => s.db.prepare('SELECT * FROM charges WHERE id = ?').get(id);

test('a payer claims through the route', async () => {
  const s = setup();
  const res = await s.h.claim(form('/student/payments/claim', { charge: String(s.chargeId) }, { cookie: s.payerCookie }));
  assert.equal(res.status, 303);
  assert.equal(where(res), `${SITE}/student/payments?claimed=1`);
  assert.equal(charge(s).status, 'claimed');
  const again = await s.h.claim(form('/student/payments/claim', { charge: String(s.chargeId) }, { cookie: s.payerCookie }));
  // A second tap (or an old tab) on a charge already claimed says it is marked, not that it failed.
  assert.equal(where(again), `${SITE}/student/payments?claimed=1`);
  assert.equal((await s.h.claim(form('/student/payments/claim', { charge: 'x' }, { cookie: s.payerCookie }))).status, 404);
});

test('the claim and settle routes carry a known method and refuse an unknown one', async () => {
  const s = setup();
  const claim = method => s.h.claim(form('/student/payments/claim', { charge: String(s.chargeId), method }, { cookie: s.payerCookie }));
  assert.equal((await claim('gold')).status, 400);
  assert.equal(charge(s).status, 'owed');
  await claim('bit');
  assert.deepEqual([charge(s).status, charge(s).method], ['claimed', 'bit']);
  const t = setup();
  const settle = method => t.h.settle(form('/tutor/payments/settle', { charge: String(t.chargeId), outcome: 'paid', method }, { cookie: t.tutorCookie }));
  assert.equal((await settle('gold')).status, 400);
  await settle('cash');
  assert.deepEqual([charge(t).status, charge(t).method], ['paid', 'cash']);
});

test('a non-payer claim is refused', async () => {
  const s = setup();
  const before = charge(s);
  const res = await s.h.claim(form('/student/payments/claim', { charge: String(s.chargeId) }, { cookie: s.kidCookie }));
  assert.equal(res.status, 403);
  assert.deepEqual(charge(s), before);
  assert.equal((await s.h.claim(form('/student/payments/claim', { charge: String(s.chargeId) }, { cookie: s.tutorCookie }))).status, 403);
  assert.equal((await s.h.claim(form('/student/payments/claim', { charge: String(s.chargeId) }))).status, 403);
});

test('a payer adds a second email; a third is refused', async () => {
  const s = setup();
  s.db.prepare("DELETE FROM student_emails WHERE email = 'kid@example.com'").run();
  const add = (email, cookie) => s.h.addFamilyEmail(form('/student/emails/add', { email }, { cookie }));
  const bad = await add('not-an-email', s.payerCookie);
  assert.equal(where(bad), `${SITE}/student/emails?error=invalid-email`);
  const ok = await add('Second@Example.com', s.payerCookie);
  assert.equal(ok.status, 303);
  assert.equal(where(ok), `${SITE}/student/emails?added=1`);
  const added = s.db.prepare("SELECT is_payer FROM student_emails WHERE email = 'second@example.com'").get();
  assert.equal(added.is_payer, 0);
  assert.equal(where(await add('third@example.com', s.payerCookie)), `${SITE}/student/emails?error=too-many-emails`);
  const kid = createSession(s.db, { kind: 'family', email: 'second@example.com', studentId: s.studentId }, false, now).token;
  assert.equal((await add('fourth@example.com', `${SESSION_COOKIE}=${kid}`)).status, 403);
});

test('the tutor settles through the route', async () => {
  const s = setup();
  const settle = (cookie, outcome = 'paid') => s.h.settle(form('/tutor/payments/settle', { charge: String(s.chargeId), outcome }, { cookie }));
  assert.equal((await settle(s.otherCookie)).status, 403);
  assert.equal((await settle(s.payerCookie)).status, 403);
  assert.equal((await settle(s.tutorCookie, 'maybe')).status, 400);
  assert.equal(where(await settle(s.tutorCookie, 'not-received')), `${SITE}/tutor/payments?error=handled`);
  const res = await settle(s.tutorCookie);
  assert.equal(res.status, 303);
  assert.equal(where(res), `${SITE}/tutor/payments?done=paid&charge=${s.chargeId}`);
  assert.equal(charge(s).status, 'paid');
  assert.equal(where(await settle(s.tutorCookie)), `${SITE}/tutor/payments?error=handled`);
});

test('not received goes back to the payments tab', async () => {
  const s = setup();
  await s.h.claim(form('/student/payments/claim', { charge: String(s.chargeId) }, { cookie: s.payerCookie }));
  const res = await s.h.settle(form('/tutor/payments/settle', { charge: String(s.chargeId), outcome: 'not-received' }, { cookie: s.ownerCookie }));
  assert.equal(where(res), `${SITE}/tutor/payments?done=not-received`);
  assert.equal(charge(s).status, 'owed');
});

test('an override posts JSON and refuses strangers', async () => {
  const s = setup();
  const path = `/tutor/students/${s.studentId}/tree`;
  const res = await s.h.override(jsonPost(path, { node: 'alg.mid', color: 'green' }, { cookie: s.tutorCookie }), String(s.studentId));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { kind: 'saved' });
  assert.equal(count(s.db, 'tree_events'), 1);
  assert.equal((await s.h.override(jsonPost(path, { node: 'alg.mid', color: 'green' }, { cookie: s.otherCookie }), String(s.studentId))).status, 403);
  assert.equal((await s.h.override(jsonPost(path, { node: 'alg.mid', color: 'gray' }, { cookie: s.tutorCookie }), String(s.studentId))).status, 400);
  assert.equal((await s.h.override(jsonPost(path, '{not json', { cookie: s.tutorCookie }), String(s.studentId))).status, 400);
  assert.equal((await s.h.override(jsonPost(path, { node: 'x'.repeat(5000), color: 'green' }, { cookie: s.tutorCookie }), String(s.studentId))).status, 413);
  assert.equal((await s.h.override(jsonPost(path, { node: 'alg.mid', color: 'green' }, { cookie: s.tutorCookie }), '9999')).status, 404);
  assert.equal((await s.h.override(jsonPost(path, { node: 'alg.mid', color: 'green' }, { cookie: s.tutorCookie }), 'abc')).status, 404);
  assert.equal((await s.h.override(jsonPost(path, { node: 'alg.mid', color: 'green' }, { cookie: s.payerCookie }), String(s.studentId))).status, 403);
  assert.equal(count(s.db, 'tree_events'), 1);
});

test('a tutor adds an email only for a student they can see', async () => {
  const s = setup();
  s.db.prepare("DELETE FROM student_emails WHERE email = 'kid@example.com'").run();
  const add = cookie => s.h.addTutorEmail(form(`/tutor/students/${s.studentId}/emails`, { email: 'kid2@example.com' }, { cookie }), String(s.studentId));
  assert.equal((await add(s.otherCookie)).status, 403);
  const ok = await add(s.tutorCookie);
  assert.equal(where(ok), `${SITE}/tutor/students/${s.studentId}?added=1`);
  assert.equal(where(await add(s.tutorCookie)), `${SITE}/tutor/students/${s.studentId}?error=duplicate-email`);
});

test('the calendar form saves or names the bad field', async () => {
  const s = setup();
  const fields = { calendarId: 'cal@example.com', busyIcs: '', meetUrl: '' };
  const save = (over, cookie = s.tutorCookie) => s.h.saveCalendar(form('/tutor/calendar/save', { ...fields, ...over }, { cookie }));
  const ok = await save({});
  assert.equal(where(ok), `${SITE}/tutor/calendar?saved=1`);
  assert.equal(s.db.prepare('SELECT calendar_id FROM tutors WHERE id = ?').get(s.tutorId).calendar_id, 'cal@example.com');
  const before = s.db.prepare('SELECT * FROM tutors WHERE id = ?').get(s.tutorId);
  assert.equal(where(await save({ meetUrl: 'nope', calendarId: 'changed@example.com' })), `${SITE}/tutor/calendar?error=meetUrl`);
  assert.deepEqual(s.db.prepare('SELECT * FROM tutors WHERE id = ?').get(s.tutorId), before);
  assert.equal((await save({ tutor: String(s.otherId) })).status, 403);
  assert.equal((await save({ tutor: String(s.otherId) }, s.ownerCookie)).status, 403, 'not even the owner');
  assert.equal(s.db.prepare('SELECT calendar_id FROM tutors WHERE id = ?').get(s.otherId).calendar_id, null);
  assert.equal((await save({}, s.payerCookie)).status, 403);
});

test('a calendar retry goes back to the dashboard', async () => {
  const s = setup();
  setTutorCalendar(s.db, s.tutorId, { calendarId: 'cal@example.com' });
  const id = addBooking(s.db, { studentId: s.studentId, tutorId: s.tutorId, startMs: DAY });
  markCalendar(s.db, id, { error: 'x' }, now);
  const retry = cookie => s.h.retryCalendar(form('/tutor/calendar/retry', { booking: String(id) }, { cookie }));
  assert.equal((await retry(s.otherCookie)).status, 403);
  const res = await retry(s.tutorCookie);
  assert.equal(where(res), `${SITE}/tutor?calendar=ok`);
  assert.equal(s.calls.length, 1);
  s.db.prepare('UPDATE bookings SET calendar_event_id = NULL WHERE id = ?').run(id);
  s.db.prepare("UPDATE tutors SET calendar_id = NULL WHERE id = ?").run(s.tutorId);
  assert.equal(where(await retry(s.tutorCookie)), `${SITE}/tutor?calendar=failed`);
});

test('cancel answers 303 back to the tutor page', async () => {
  const s = setup();
  const future = addBooking(s.db, { studentId: s.studentId, tutorId: s.tutorId, startMs: DAY });
  markCalendar(s.db, future, { calendarId: 'cal@example.com', eventId: 'ev-9' }, now);
  const cancel = (id, fields, cookie) => s.h.cancelLesson(form(`/tutor/bookings/${id}/cancel`, fields, { cookie }), String(id));
  assert.equal((await cancel(future, {}, s.payerCookie)).status, 403);
  assert.equal((await cancel(future, {}, s.kidCookie)).status, 403);
  assert.equal(where(await cancel(future, { back: `/tutor/students/${s.studentId}` }, s.otherCookie)),
    `${SITE}/tutor/students/${s.studentId}?error=forbidden`);
  assert.equal(s.db.prepare('SELECT status FROM bookings WHERE id = ?').get(future).status, 'booked');
  const res = await cancel(future, { back: `/tutor/students/${s.studentId}` }, s.tutorCookie);
  assert.equal(res.status, 303);
  assert.equal(where(res), `${SITE}/tutor/students/${s.studentId}?cancelled=1`);
  assert.deepEqual(s.cancels, [['cal@example.com', 'ev-9']]);
  assert.equal(where(await cancel(future, { back: '/tutor' }, s.tutorCookie)), `${SITE}/tutor?error=already`);
  // back must be a /tutor path on this site; anything else goes to the dashboard.
  s.db.prepare("UPDATE charges SET status = 'paid' WHERE id = ?").run(s.chargeId);
  assert.equal(where(await cancel(s.bookingId, { back: 'https://evil.example/tutor' }, s.tutorCookie)), `${SITE}/tutor?cancelled=paid`);
  for (const back of ['//evil.example/tutor', '/tutorx', '/student', '/tutor/../student', '/tutor?x=1']) {
    const id = addBooking(s.db, { studentId: s.studentId, tutorId: s.tutorId, startMs: 3 * DAY });
    assert.equal(where(await cancel(id, { back }, s.tutorCookie)), `${SITE}/tutor?cancelled=1`, back);
  }
  assert.equal(where(await cancel(9999, {}, s.tutorCookie)), `${SITE}/tutor?error=not-found`);
  assert.equal((await cancel('x', {}, s.tutorCookie)).status, 404);
});

test('a cross-site post is refused', async () => {
  const s = setup();
  const evil = { origin: 'https://evil.example', cookie: s.ownerCookie };
  const responses = await Promise.all([
    s.h.claim(form('/student/payments/claim', { charge: String(s.chargeId) }, { ...evil, cookie: s.payerCookie })),
    s.h.addFamilyEmail(form('/student/emails/add', { email: 'x@example.com' }, { ...evil, cookie: s.payerCookie })),
    s.h.settle(form('/tutor/payments/settle', { charge: String(s.chargeId), outcome: 'paid' }, evil)),
    s.h.override(jsonPost(`/tutor/students/${s.studentId}/tree`, { node: 'alg.mid', color: 'green' }, evil), String(s.studentId)),
    s.h.addTutorEmail(form(`/tutor/students/${s.studentId}/emails`, { email: 'x@example.com' }, evil), String(s.studentId)),
    s.h.saveCalendar(form('/tutor/calendar/save', { availabilitySource: 'hours' }, evil)),
    s.h.retryCalendar(form('/tutor/calendar/retry', { booking: String(s.bookingId) }, evil)),
    s.h.cancelLesson(form(`/tutor/bookings/${s.bookingId}/cancel`, {}, evil), String(s.bookingId)),
  ]);
  assert.deepEqual(responses.map(r => r.status), [403, 403, 403, 403, 403, 403, 403, 403]);
  assert.equal(s.db.prepare('SELECT status FROM bookings WHERE id = ?').get(s.bookingId).status, 'booked');
  assert.equal(charge(s).status, 'owed');
  assert.equal(count(s.db, 'tree_events'), 0);
});

const APP = new URL('../../../../frontend/app/', import.meta.url);
const ROUTES = [
  'student/payments/claim/route.ts', 'student/emails/add/route.ts', 'tutor/payments/settle/route.ts',
  'tutor/students/[student]/tree/route.ts', 'tutor/students/[student]/emails/route.ts',
  'tutor/calendar/save/route.ts', 'tutor/calendar/retry/route.ts', 'tutor/bookings/[booking]/cancel/route.ts',
];

test('the page routes only delegate', () => {
  for (const path of ROUTES) {
    const src = readFileSync(new URL(path, APP), 'utf8');
    assert.match(src, /pageHandlers\(\)\.\w+\(req/, path);
    assert.deepEqual([...src.matchAll(/export const (\w+)/g)].map(m => m[1]), ['POST'], path);
    assert.ok(src.trimEnd().split('\n').length <= 6, path);
  }
});

test('a cancel tells the tutor about a claim and a calendar event left behind', async () => {
  const s = setup();
  const future = addBooking(s.db, { studentId: s.studentId, tutorId: s.tutorId, startMs: DAY });
  s.db.prepare("INSERT INTO charges (booking_id, student_id, amount_agorot, status, claimed_at, created_at, updated_at) VALUES (?, ?, 21500, 'claimed', ?, ?, ?)")
    .run(future, s.studentId, iso(0), iso(0), iso(0));
  markCalendar(s.db, future, { calendarId: 'c', eventId: 'e' }, now);
  const h = createPageHandlers({ db: s.db, master: s.master, now: () => now, siteUrl: SITE, calendar: null, calendarCancel: async () => { throw new Error('503'); } });
  const quiet = console.error; console.error = () => {};
  try {
    const res = await h.cancelLesson(form(`/tutor/bookings/${future}/cancel`, {}, { cookie: s.tutorCookie }), String(future));
    assert.equal(where(res), `${SITE}/tutor?cancelled=claimed&calendar=failed`);
  } finally { console.error = quiet; }
});

test('a wrong "paid" can be undone from the payments page', async () => {
  const s = setup();
  const settle = outcome => s.h.settle(form('/tutor/payments/settle', { charge: String(s.chargeId), outcome }, { cookie: s.tutorCookie }));
  s.db.prepare("UPDATE charges SET status = 'claimed', claimed_at = updated_at WHERE id = ?").run(s.chargeId);
  assert.equal(where(await settle('paid')), `${SITE}/tutor/payments?done=paid&charge=${s.chargeId}`);
  assert.equal(where(await settle('reopen')), `${SITE}/tutor/payments?done=reopened`);
  assert.equal(charge(s).status, 'claimed');
});
