// tests/unit/backend/booking/store.test.mjs
//
// Bookings, holds and charges. A booked lesson or a live hold takes its time;
// a hold lives 24 hours or until its lesson, whichever comes first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../../../frontend/lib/server/db.ts';
import {
  HOLD_HOURS, MAX_OPEN_HOLDS, busyFor, slotTaken, insertBooking, getBooking,
  createHold, readHold, finishHold, expireHolds, markCalendar,
} from '../../../../frontend/lib/server/booking/store.ts';
import { seedStudent } from '../helpers.mjs';

const now = new Date('2026-12-20T06:00:00.000Z');
const at = (h, m = 0) => new Date(Date.UTC(2026, 11, 21, h, m)).toISOString();

function setup() {
  const db = openDatabase(':memory:');
  const studentId = seedStudent(db, { grade: 9 });
  const tutorId = Number(db.prepare('SELECT tutor_id FROM students WHERE id = ?').get(studentId).tutor_id);
  return { db, studentId, tutorId };
}

const lesson = (studentId, tutorId, over = {}) => ({
  studentId, tutorId, start: at(10), end: at(11, 30), minutes: 90, mode: 'online',
  topicKey: null, topicOther: 'שברים', note: '', phone: '0500000000', contactEmail: 'family@example.com', ...over,
});

const holdFor = (tutorId, over = {}) => ({
  email: 'family@example.com', tutorId, start: at(14), end: at(14, 45), request: { first: 'Dana' }, fileIds: [3, 4], ...over,
});

test('a booking takes its slot and creates its charge', () => {
  const { db, studentId, tutorId } = setup();
  const { bookingId, chargeId } = insertBooking(db, lesson(studentId, tutorId), now);
  assert.equal(slotTaken(db, tutorId, at(11), at(12), now), true);
  assert.equal(slotTaken(db, tutorId, at(9), at(10, 15), now), true);
  assert.equal(slotTaken(db, tutorId, at(11, 30), at(12, 15), now), false, 'touching the end is free');
  assert.equal(slotTaken(db, tutorId, at(9, 15), at(10), now), false, 'touching the start is free');
  const charge = db.prepare('SELECT * FROM charges WHERE id = ?').get(chargeId);
  assert.equal(charge.amount_agorot, 21500);
  assert.equal(charge.status, 'owed');
  assert.equal(charge.booking_id, bookingId);
  assert.equal(charge.student_id, studentId);
  const b = getBooking(db, bookingId);
  assert.equal(b.status, 'booked');
  assert.equal(b.start, at(10));
  assert.equal(b.minutes, 90);
  assert.equal(b.topicOther, 'שברים');
  assert.equal(b.calendarEventId, null);
  assert.equal(getBooking(db, bookingId + 1), null);
  assert.deepEqual(busyFor(db, tutorId, at(0), at(23), now), [{ start: at(10), end: at(11, 30) }]);
});

test('times are normalized to UTC ISO strings', () => {
  const { db, studentId, tutorId } = setup();
  const { bookingId } = insertBooking(db, lesson(studentId, tutorId, { start: '2026-12-21T12:00:00+02:00', end: '2026-12-21T13:30:00+02:00' }), now);
  assert.equal(getBooking(db, bookingId).start, at(10));
  assert.equal(slotTaken(db, tutorId, '2026-12-21T12:30:00+02:00', '2026-12-21T13:00:00+02:00', now), true);
});

test('a live hold blocks its slot until it expires', () => {
  const { db, tutorId } = setup();
  const r = createHold(db, holdFor(tutorId), now);
  assert.equal(typeof r, 'object');
  assert.equal(slotTaken(db, tutorId, at(14, 30), at(15), now), true);
  assert.equal(slotTaken(db, tutorId, at(14, 30), at(15), now, r.holdId), false, 'its own hold does not block it');
  assert.equal(createHold(db, holdFor(tutorId, { email: 'other@example.com' }), now), 'taken');
  const hold = readHold(db, r.token, now);
  const after = new Date(Date.parse(hold.expiresAt) + 1);
  assert.equal(slotTaken(db, tutorId, at(14, 30), at(15), after), false);
  assert.deepEqual(busyFor(db, tutorId, at(0), at(23), now), [{ start: at(14), end: at(14, 45) }]);
  assert.deepEqual(busyFor(db, tutorId, at(0), at(23), after), []);
  assert.deepEqual(expireHolds(db, now), [], 'nothing expires early');
  assert.deepEqual(expireHolds(db, after), [{ holdId: r.holdId, fileIds: [3, 4] }]);
  assert.deepEqual(expireHolds(db, after), [], 'once');
});

test('a hold lasts 24 hours or until the lesson, whichever comes first', () => {
  const { db, tutorId } = setup();
  assert.equal(HOLD_HOURS, 24);
  const soonStart = new Date(now.getTime() + 3 * 3600_000).toISOString();
  const soonEnd = new Date(now.getTime() + 3.75 * 3600_000).toISOString();
  const soon = createHold(db, holdFor(tutorId, { start: soonStart, end: soonEnd }), now);
  assert.equal(readHold(db, soon.token, now).expiresAt, soonStart);
  const laterStart = new Date(now.getTime() + 3 * 86400_000).toISOString();
  const laterEnd = new Date(now.getTime() + 3 * 86400_000 + 45 * 60_000).toISOString();
  const later = createHold(db, holdFor(tutorId, { start: laterStart, end: laterEnd }), now);
  assert.equal(readHold(db, later.token, now).expiresAt, new Date(now.getTime() + 24 * 3600_000).toISOString());
});

test('an email has at most 5 open holds', () => {
  const { db, tutorId } = setup();
  assert.equal(MAX_OPEN_HOLDS, 5);
  for (let i = 0; i < 5; i++) {
    const r = createHold(db, holdFor(tutorId, { start: at(8 + i), end: at(8 + i, 45) }), now);
    assert.equal(typeof r, 'object', `hold ${i + 1}`);
  }
  assert.equal(createHold(db, holdFor(tutorId, { start: at(15), end: at(15, 45) }), now), 'too-many');
  assert.equal(typeof createHold(db, holdFor(tutorId, { email: 'other@example.com', start: at(15), end: at(15, 45) }), now), 'object');
});

test('a hold is confirmed once', () => {
  const { db, studentId, tutorId } = setup();
  const r = createHold(db, holdFor(tutorId), now);
  const hold = readHold(db, r.token, now);
  assert.equal(hold.id, r.holdId);
  assert.equal(hold.email, 'family@example.com');
  assert.equal(hold.tutorId, tutorId);
  assert.deepEqual(hold.request, { first: 'Dana' });
  assert.deepEqual(hold.fileIds, [3, 4]);
  const { bookingId } = insertBooking(db, lesson(studentId, tutorId, { start: at(14), end: at(14, 45), minutes: 45 }), now);
  assert.equal(finishHold(db, r.holdId, bookingId), true);
  assert.equal(finishHold(db, r.holdId, bookingId), false);
  assert.equal(readHold(db, r.token, now), null);
  assert.equal(readHold(db, 'not-a-token', now), null);
  assert.equal(readHold(db, 'a'.repeat(43), now), null);
});

test('a cancelled booking frees its slot', () => {
  const { db, studentId, tutorId } = setup();
  const { bookingId } = insertBooking(db, lesson(studentId, tutorId), now);
  db.prepare("UPDATE bookings SET status='cancelled' WHERE id = ?").run(bookingId);
  assert.equal(slotTaken(db, tutorId, at(10), at(11, 30), now), false);
});

test('the calendar outcome is recorded on the booking', () => {
  const { db, studentId, tutorId } = setup();
  const a = insertBooking(db, lesson(studentId, tutorId), now).bookingId;
  const b = insertBooking(db, lesson(studentId, tutorId, { start: at(12), end: at(12, 45), minutes: 45 }), now).bookingId;
  markCalendar(db, a, { calendarId: 'cal@example.com', eventId: 'ev1' }, now);
  markCalendar(db, b, { error: 'no service account' }, now);
  assert.equal(getBooking(db, a).calendarEventId, 'ev1');
  assert.equal(getBooking(db, a).calendarFailedAt, null);
  assert.equal(getBooking(db, b).calendarFailedAt, now.toISOString());
  assert.equal(db.prepare('SELECT calendar_error FROM bookings WHERE id = ?').get(b).calendar_error, 'no service account');
});
