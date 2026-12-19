// A tutor cancels a lesson (owner ruling 2026-12-19: only tutors cancel, at any time; families ask on WhatsApp).
// Cancelling the lesson cancels its charge, unless it was paid; the calendar event goes; the time is offered again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../../../frontend/lib/server/db.ts';
import { activeTutorById } from '../../../../frontend/lib/server/accounts.ts';
import { cancelBooking } from '../../../../frontend/lib/server/booking/cancel.ts';
import { availableSlots } from '../../../../frontend/lib/server/booking/availability.ts';
import { insertBooking, markCalendar } from '../../../../frontend/lib/server/booking/store.ts';
import { setTutorCalendar } from '../../../../frontend/lib/server/booking/tutor-calendar.ts';
import { addBooking, DAY, iso, loopDb, now } from '../tutor/loop-fixture.mjs';
import { NOW } from '../helpers.mjs';

function addCharge(db, bookingId, studentId, status = 'owed') {
  return Number(db.prepare('INSERT INTO charges (booking_id, student_id, amount_agorot, status, created_at, updated_at) VALUES (?, ?, 21500, ?, ?, ?)')
    .run(bookingId, studentId, status, iso(0), iso(0)).lastInsertRowid);
}

function setup({ chargeStatus = 'owed', calendarCancel } = {}) {
  const s = loopDb();
  const bookingId = addBooking(s.db, { studentId: s.studentId, tutorId: s.tutorId, startMs: DAY });
  markCalendar(s.db, bookingId, { calendarId: 'tutor-cal@example.com', eventId: 'ev-1' }, now);
  const chargeId = addCharge(s.db, bookingId, s.studentId, chargeStatus);
  const calls = [];
  const deps = {
    db: s.db, now: () => now,
    calendarCancel: calendarCancel ?? (async (calendarId, eventId) => { calls.push([calendarId, eventId]); }),
  };
  return { ...s, bookingId, chargeId, calls, deps };
}
const booking = (s, id = s.bookingId) => s.db.prepare('SELECT * FROM bookings WHERE id = ?').get(id);
const charge = (s, id = s.chargeId) => s.db.prepare('SELECT * FROM charges WHERE id = ?').get(id);

test('the lesson\'s tutor cancels it and its charge', async () => {
  const s = setup();
  assert.deepEqual(await cancelBooking(s.deps, s.tutor, s.bookingId), { result: 'cancelled', kept: null, calendarFailed: false });
  assert.equal(booking(s).status, 'cancelled');
  assert.equal(charge(s).status, 'cancelled');
  assert.equal(charge(s).updated_at, now.toISOString());
  assert.deepEqual(s.calls, [['tutor-cal@example.com', 'ev-1']]);
});

test('another tutor cannot cancel; the owner can', async () => {
  const s = setup();
  const before = [booking(s), charge(s)];
  assert.deepEqual(await cancelBooking(s.deps, s.other, s.bookingId), { result: 'forbidden', kept: null, calendarFailed: false });
  assert.deepEqual([booking(s), charge(s)], before);
  assert.equal(s.calls.length, 0);
  assert.equal((await cancelBooking(s.deps, s.owner, s.bookingId)).result, 'cancelled');
  assert.equal(booking(s).status, 'cancelled');
  assert.equal((await cancelBooking(s.deps, s.tutor, 9999)).result, 'not-found');
});

test('a paid lesson keeps its payment', async () => {
  const s = setup({ chargeStatus: 'paid' });
  assert.deepEqual(await cancelBooking(s.deps, s.tutor, s.bookingId), { result: 'cancelled', kept: 'paid', calendarFailed: false });
  assert.equal(booking(s).status, 'cancelled');
  assert.equal(charge(s).status, 'paid');
});

test('a claimed lesson\'s charge is cancelled, and the tutor is told the family said it paid', async () => {
  const s = setup({ chargeStatus: 'claimed' });
  assert.deepEqual(await cancelBooking(s.deps, s.tutor, s.bookingId), { result: 'cancelled', kept: 'claimed', calendarFailed: false });
  assert.equal(charge(s).status, 'cancelled');
});

test('a cancelled or reported lesson is refused', async () => {
  const s = setup();
  await cancelBooking(s.deps, s.tutor, s.bookingId);
  assert.deepEqual(await cancelBooking(s.deps, s.tutor, s.bookingId), { result: 'already', kept: null, calendarFailed: false });
  assert.equal(s.calls.length, 1);
  const taught = addBooking(s.db, { studentId: s.studentId, tutorId: s.tutorId, startMs: -DAY });
  const taughtCharge = addCharge(s.db, taught, s.studentId);
  s.db.prepare("INSERT INTO lesson_reports (booking_id, student_id, tutor_id, pdf_size, pdf_sha256, created_at) VALUES (?, ?, ?, 10, 'x', ?)")
    .run(taught, s.studentId, s.tutorId, iso(0));
  assert.deepEqual(await cancelBooking(s.deps, s.owner, taught), { result: 'reported', kept: null, calendarFailed: false });
  assert.equal(booking(s, taught).status, 'booked');
  assert.equal(charge(s, taughtCharge).status, 'owed');
});

test('a calendar failure does not undo the cancel', async () => {
  const s = setup({ calendarCancel: async () => { throw new Error('Calendar error 503'); } });
  const errors = [];
  const original = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  try {
    assert.deepEqual(await cancelBooking(s.deps, s.tutor, s.bookingId), { result: 'cancelled', kept: null, calendarFailed: true });
  } finally {
    console.error = original;
  }
  assert.equal(booking(s).status, 'cancelled');
  assert.equal(charge(s).status, 'cancelled');
  assert.equal(errors.length, 1);
});

test('a lesson with no calendar event, or no calendar, is cancelled without one', async () => {
  const s = setup();
  const plain = addBooking(s.db, { studentId: s.studentId, tutorId: s.tutorId, startMs: 2 * DAY });
  assert.equal((await cancelBooking(s.deps, s.tutor, plain)).result, 'cancelled');
  assert.equal(s.calls.length, 0);
  assert.equal((await cancelBooking({ ...s.deps, calendarCancel: null }, s.tutor, s.bookingId)).result, 'cancelled');
  assert.equal(booking(s).status, 'cancelled');
});

test('the freed time is offered again', async () => {
  // Sunday 2026-12-20 08:00 in Israel: the booking window starts Monday 2026-12-21. Hours mode, default hours.
  const sunday = new Date('2026-12-20T06:00:00.000Z');
  const mon = (hh, mm = 0) => new Date(Date.UTC(2026, 11, 21, hh - 2, mm)).toISOString();
  const db = openDatabase(':memory:');
  db.prepare("INSERT INTO tutors (email, name, role, created_at) VALUES ('a@example.com', 'A', 'tutor', ?)").run(NOW);
  const tutorId = Number(db.prepare("SELECT id FROM tutors WHERE email = 'a@example.com'").get().id);
  setTutorCalendar(db, tutorId, { calendarId: 'cal-a@example.com', busyIcs: ['https://cal.example/a.ics'] });
  const r = db.prepare("INSERT INTO students (first_name, last_name, grade, levels, tutor_id, created_at) VALUES ('Dana', 'Cohen', 8, '[]', ?, ?)").run(tutorId, NOW);
  const studentId = Number(r.lastInsertRowid);
  db.prepare("INSERT INTO student_emails (student_id, email, is_payer, added_at) VALUES (?, 'dana@example.com', 1, ?)").run(studentId, NOW);
  const { bookingId } = insertBooking(db, {
    studentId, tutorId, start: mon(16), end: mon(17, 30), minutes: 90, mode: 'online',
    topicKey: null, topicOther: null, note: '', phone: '050-123-4567', contactEmail: 'dana@example.com',
  }, sunday);
  const slotDeps = { db, now: () => sunday, readCalendar: async () => ({ busy: [], windows: [], taggedBusy: [], failed: 0 }) };
  const offered = async () => (await availableSlots(slotDeps, 90, { studentId })).map(x => x.start);
  assert.ok(!(await offered()).includes(mon(16)));
  const deps = { db, now: () => sunday, calendarCancel: null };
  assert.equal((await cancelBooking(deps, activeTutorById(db, tutorId), bookingId)).result, 'cancelled');
  assert.ok((await offered()).includes(mon(16)));
});

test('without calendar access a lesson with an event reports the event was not removed', async () => {
  const s = setup();
  assert.deepEqual(await cancelBooking({ ...s.deps, calendarCancel: null }, s.tutor, s.bookingId), { result: 'cancelled', kept: null, calendarFailed: true });
});
