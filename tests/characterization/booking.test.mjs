// tests/characterization/booking.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, login, familySession } from './harness.mjs';
import { bookableSlot } from '../booking-slot.mjs';

// The repo's own portal/ directory — never where a test's fabricated
// bookings should land. See server/enroll.mjs's PORTAL_DIR override. It is
// no longer tracked (student records left git on 2026-09-25), so a fresh
// checkout has no such directory at all: absent counts as empty, and a
// booking that created it would still show up as new entries.
const REAL_PORTAL_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'portal');
const portalEntries = () => existsSync(REAL_PORTAL_DIR) ? readdirSync(REAL_PORTAL_DIR).sort() : [];

/** A future slot inside the 7-day window POST /api/book accepts. */
const SLOT = bookableSlot({ day: 1, hour: 10, minutes: 45 });

// `email` is required since the family-access rebuild: it is the address
// the portal link is sent to, and identity for a returning family. See the
// 'booking-requires-email' entry in expected-changes.mjs.
const booking = (over = {}) => ({
  name: 'דנה כהן', subject: 'מתמטיקה', request: 'פונקציות',
  phone: '0501234567', email: 'dana@example.com', level: 'כיתה י', durationMin: 45,
  ...SLOT, ...over,
});

test('rejects a booking missing required fields', async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const r = await fetch(`${baseUrl}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'דנה' }),
    });
    assert.equal(r.status, 400);
    assert.deepEqual(await r.json(), { error: 'חסרים כמה פרטים בהזמנה. בדקו את הטופס ונסו שוב.' });
  } finally { await stop(); }
});

test('books an hour and falls back to email when no calendar is configured', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const r = await fetch(`${baseUrl}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(booking()),
    });
    assert.equal(r.status, 200);
    const body = await r.json();
    assert.equal(body.ok, false, 'no service account → not a calendar write');
    assert.equal(body.fallback, true);
    assert.equal(body.emailed, false, 'no GMAIL_* → email skipped, not attempted');
    assert.equal(body.familyEmailed, false, 'the family email is skipped for the same reason');

    // The handoff is what the success screen renders, and it must be
    // present even when mail is unavailable — an unreachable family is the
    // exact failure this replaced.
    assert.ok(body.portal, 'a booking must hand back a portal link');
    assert.ok(body.portal.link.includes('/enter#'), 'the handoff must be a fragment-delivered one-time link');
    assert.equal(body.portal.studentName, 'דנה כהן');
    assert.equal(body.portal.isNewFamily, true);

    // A booking that never records which enrollment it is for can never be
    // reported on later (the lesson-report feature resolves its plan
    // through this exact column) — assert it directly here, where the
    // booking is made, rather than three features downstream.
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(dbPath);
    const row = db.prepare(`SELECT enrollment_id FROM bookings_v2 ORDER BY id DESC LIMIT 1`).get();
    db.close();
    assert.ok(row.enrollment_id != null, 'a booking must record which enrollment it belongs to');
  } finally { await stop(); }
});

test("a parent's lesson request is persisted with its source, linked to the booking and student", async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const r = await fetch(`${baseUrl}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(booking({ request: 'לתרגל משוואות ריבועיות לקראת המבחן' })),
    });
    assert.equal(r.status, 200);

    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(dbPath);
    const b = db.prepare(`SELECT id, student_id FROM bookings_v2 ORDER BY id DESC LIMIT 1`).get();
    const row = db.prepare(`SELECT * FROM lesson_requests ORDER BY id DESC LIMIT 1`).get();
    db.close();

    assert.ok(row, 'the request must be persisted, not survive only in an email');
    assert.equal(row.source, 'parent');
    assert.equal(row.text, 'לתרגל משוואות ריבועיות לקראת המבחן');
    assert.equal(row.booking_id, b.id);
    assert.equal(row.student_id, b.student_id);
  } finally { await stop(); }
});

test('an empty request writes no lesson_requests row', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const r = await fetch(`${baseUrl}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(booking({ request: '' })),
    });
    assert.equal(r.status, 200);

    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(dbPath);
    const count = db.prepare(`SELECT COUNT(*) AS n FROM lesson_requests`).get().n;
    db.close();
    assert.equal(count, 0, 'an empty request must not be recorded as if it were a real one');
  } finally { await stop(); }
});

test('a non-string request does not 500 the booking — it succeeds and stores the coerced text', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    // BookBody is only a compile-time shape over an unvalidated JSON body,
    // and isComplete() never inspects request/topic — a bare `.trim()` on
    // this used to throw mid-booking, after the family was already
    // enrolled and the hour claimed, leaving a cancelled booking and a
    // voided charge behind a 500. It must not, for an optional field.
    const r = await fetch(`${baseUrl}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(booking({ request: 5 })),
    });
    assert.equal(r.status, 200, 'a non-string request must not crash the booking');
    const responseBody = await r.json();
    assert.equal(responseBody.ok, false, 'no service account → fallback path, same as any other booking');

    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(dbPath);
    const b = db.prepare(`SELECT id, status FROM bookings_v2 ORDER BY id DESC LIMIT 1`).get();
    const row = db.prepare(`SELECT text FROM lesson_requests ORDER BY id DESC LIMIT 1`).get();
    db.close();

    assert.equal(b.status, 'confirmed', 'the booking must not be cancelled for an optional field');
    assert.ok(row, 'the coerced request must still be recorded');
    assert.equal(row.text, '5', 'String(b.request) is what gets stored, not a thrown error');
  } finally { await stop(); }
});

test('a malformed request is dropped, so a valid legacy topic is still stored', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const r = await fetch(`${baseUrl}/api/book`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(booking({ request: {}, topic: 'נגזרות' })),
    });
    assert.equal(r.status, 200);
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(dbPath);
    const row = db.prepare(`SELECT text FROM lesson_requests ORDER BY id DESC LIMIT 1`).get();
    db.close();
    assert.equal(row?.text, 'נגזרות');
  } finally { await stop(); }
});

test("an older client still sending `topic` is accepted as a deprecated alias for the request", async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const rest = booking();
    delete rest.request;
    const r = await fetch(`${baseUrl}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...rest, topic: 'נגזרות' }),
    });
    assert.equal(r.status, 200);

    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(dbPath);
    const row = db.prepare(`SELECT text, source FROM lesson_requests ORDER BY id DESC LIMIT 1`).get();
    db.close();
    assert.equal(row.text, 'נגזרות', 'a pre-rename client posting `topic` must not lose the note');
    assert.equal(row.source, 'parent');
  } finally { await stop(); }
});

test('a booking with no email is refused rather than enrolling an unreachable family', async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const { email, ...noEmail } = booking();
    const r = await fetch(`${baseUrl}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(noEmail),
    });
    assert.equal(r.status, 400);
    assert.match((await r.json()).error, /מייל/);
  } finally { await stop(); }
});

test('booking twice with the same email is one family, not two', async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const post = (over, cookie) => fetch(`${baseUrl}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      body: JSON.stringify(booking(over)),
    }).then(r => r.json());

    // Same child, same address in a different case — the returning-family
    // path that used to depend on a "have you booked before?" toggle
    // defaulting to "no", and on a globally unique password. Booked signed
    // in: a booking by email alone no longer hands over the family's
    // details (booking-link-leak.test.mjs).
    const first = await post({});
    const session = await familySession(first.portal.link);
    const second = await post({
      email: 'DANA@Example.com  ',
      ...bookableSlot({ day: 2, hour: 10, minutes: 45 }),
    }, session);
    assert.equal(second.portal.code, first.portal.code, 'a returning family must not fork into a second student');
    assert.equal(second.portal.isNewFamily, false);

    // A sibling on the same account is a new student, not a new family.
    const sibling = await post({
      name: 'יונתן כהן',
      ...bookableSlot({ day: 3, hour: 10, minutes: 45 }),
    }, session);
    assert.notEqual(sibling.portal.code, first.portal.code);
    assert.equal(sibling.portal.isNewFamily, false);

    // The newest account link reaches both children; issuing it superseded
    // the older unused link for this same account scope.
    const cookie = await familySession(sibling.portal.link);
    for (const code of [first.portal.code, sibling.portal.code]) {
      const r = await fetch(`${baseUrl}/api/portal/${code}`, { headers: { Cookie: cookie } });
      assert.equal(r.status, 200, `the account link must open ${code}`);
    }
  } finally { await stop(); }
});

test('the same hour cannot be booked twice', async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const first = await fetch(`${baseUrl}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(booking()),
    });
    assert.equal(first.status, 200);

    const second = await fetch(`${baseUrl}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(booking({ name: 'יוסי לוי', phone: '0527654321' })),
    });
    assert.equal(second.status, 409);
    assert.deepEqual(await second.json(), { error: 'השעה הזאת כבר לא פנויה. בחרו שעה אחרת.' });
  } finally { await stop(); }
});

test('two simultaneous bookings of one hour produce exactly one winner', async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const post = name => fetch(`${baseUrl}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(booking({ name })),
    });

    const [a, b] = await Promise.all([post('הורה א'), post('הורה ב')]);
    const statuses = [a.status, b.status].sort();
    assert.deepEqual(statuses, [200, 409], 'exactly one booking must win the hour');
  } finally { await stop(); }
});

test('an hour that has passed or lies past the 7-day window is refused and books nothing', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const DAY_MS = 24 * 3600 * 1000;
    const hourAt = ms => {
      const start = new Date(Math.floor(ms / 3600_000) * 3600_000);
      return { start: start.toISOString(), end: new Date(start.getTime() + 45 * 60_000).toISOString() };
    };
    const yesterday = hourAt(Date.now() - DAY_MS);
    const monthAhead = hourAt(Date.parse(SLOT.start) + 30 * DAY_MS);
    for (const [label, slot] of [['yesterday', yesterday], ['30 days ahead', monthAhead]]) {
      const r = await fetch(`${baseUrl}/api/book`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(booking(slot)),
      });
      assert.equal(r.status, 400, `a lesson ${label} must be refused`);
      assert.deepEqual(await r.json(), { error: 'המועד הזה כבר לא פנוי להזמנה. רעננו את הדף ובחרו שעה מהרשימה.' });
    }
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(dbPath);
    const count = db.prepare(`SELECT COUNT(*) AS n FROM bookings_v2`).get().n;
    db.close();
    assert.equal(count, 0, 'a refused hour must leave no booking behind');
  } finally { await stop(); }
});

test('a booking writes no files into the real portal directory', async () => {
  const before = portalEntries();
  const { baseUrl, stop } = await startServer();
  try {
    const r = await fetch(`${baseUrl}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(booking()),
    });
    assert.equal(r.status, 200);
  } finally { await stop(); }
  const after = portalEntries();
  assert.deepEqual(after, before, 'a booking must never write into the tracked portal/ directory');
});

test('a booked student can be read back through their own portal page', async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const r = await fetch(`${baseUrl}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(booking({ name: 'תלמיד בדיקה', email: 'reach@example.com' })),
    });
    assert.equal(r.status, 200);
    const { portal } = await r.json();

    // The family reaches their page from the booking response itself. This
    // is the whole point of the rebuild: the link used to exist only in the
    // tutor's inbox, so this test had to log in AS THE TUTOR and read the
    // student's password out of her dashboard to check that a family could
    // get in. That it needed the tutor's session to prove a family's access
    // was the bug, stated as a test.
    const cookie = await familySession(portal.link);
    const portalRes = await fetch(`${baseUrl}/api/portal/${portal.code}`, { headers: { Cookie: cookie } });
    assert.equal(portalRes.status, 200);
    assert.equal((await portalRes.json()).name, 'תלמיד בדיקה');

    // And the tutor still sees the enrolment on her own roster.
    const tutor = await login(baseUrl);
    const { students } = await (await fetch(`${baseUrl}/api/students`, { headers: { Cookie: tutor } })).json();
    const enrolled = students.find(s => s.name === 'תלמיד בדיקה');
    assert.ok(enrolled, 'the booking must have enrolled a student findable by name');
    assert.equal(enrolled.email, 'reach@example.com');
  } finally { await stop(); }
});

test('booking fields must be real text of a sane length, checked before anyone is enrolled', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const post = over => fetch(`${baseUrl}/api/book`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(booking(over)),
    });
    assert.equal((await post({ name: { first: 'דנה' } })).status, 400, 'an object name is not a name');
    assert.equal((await post({ level: ['כיתה י'] })).status, 400, 'an array level is not a level');
    const long = await post({ name: 'א'.repeat(101) });
    assert.equal(long.status, 400, 'a name past 100 characters is refused');
    assert.match((await long.json()).error, /ארוך מדי/, 'with the too-long message, not the missing-details one');
    const phone = await post({ phone: 'call me' });
    assert.equal(phone.status, 400);
    assert.deepEqual(await phone.json(), { error: 'כתבו מספר טלפון ישראלי, למשל 0541234567' });
    const both = await post({ name: null, phone: 'call me' });
    assert.equal(both.status, 400);
    assert.match((await both.json()).error, /חסרים כמה פרטים/, 'a missing field is reported before the phone format');

    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(dbPath);
    const students = db.prepare(`SELECT COUNT(*) AS n FROM students_v2`).get().n;
    db.close();
    assert.equal(students, 0, 'a refused booking must not leave a student behind');

    const padded = await post({ name: `  ${'א'.repeat(100)}  ` });
    assert.equal(padded.status, 200, 'the cap applies after trimming');

    const noSubject = await post({
      subject: null, name: 'נועה לוי', email: 'no-subject@example.com', phone: '0527654321',
      ...bookableSlot({ day: 2, hour: 12, minutes: 45 }),
    });
    assert.equal(noSubject.status, 200, 'a null subject falls back to the default subject');
    const check = new DatabaseSync(dbPath, { readOnly: true });
    const enrolled = check.prepare(`
      SELECT e.subject FROM enrollments e JOIN students_v2 s ON s.id = e.student_id
        JOIN accounts a ON a.id = s.account_id WHERE a.email = ?`).get('no-subject@example.com');
    check.close();
    assert.equal(enrolled?.subject, 'מתמטיקה');
  } finally { await stop(); }
});
