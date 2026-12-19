// A past lesson the import brings in only for its unpaid charge: history, never waiting for a report or a reminder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { busyFor, insertBooking, slotTaken } from '../../../../frontend/lib/server/booking/store.ts';
import { reportsWaiting, upcomingLessons } from '../../../../frontend/lib/server/prep/lessons.ts';
import { reminderCandidates } from '../../../../frontend/lib/server/reports/reminder.ts';
import { fileReport, reportableBooking } from '../../../../frontend/lib/server/reports/file.ts';
import { familyReminderCandidates } from '../../../../frontend/lib/server/cron/remind-family.ts';
import { familyCharges, tutorPayments } from '../../../../frontend/lib/server/payments.ts';
import { tutorStudents, cancellableLessons } from '../../../../frontend/lib/server/views/students.ts';
import { familyLessons } from '../../../../frontend/lib/server/views/lessons.ts';
import { loopDb, now, HOUR, iso } from '../tutor/loop-fixture.mjs';

function book(w, startMs, { historyOnly = false, minutes = 90 } = {}) {
  const { bookingId, chargeId } = insertBooking(w.db, {
    studentId: w.studentId, tutorId: w.tutorId, start: iso(startMs), end: iso(startMs + minutes * 60_000), minutes, mode: 'online',
    topicKey: null, topicOther: null, note: '', phone: '0500000000', contactEmail: 'parent@example.com',
  }, now);
  if (historyOnly) w.db.prepare('UPDATE bookings SET history_only = 1 WHERE id = ?').run(bookingId);
  return { bookingId, chargeId };
}

test('the column defaults to 0 and takes only 0 or 1', () => {
  const w = loopDb();
  const { bookingId } = book(w, -5 * HOUR);
  assert.equal(w.db.prepare('SELECT history_only FROM bookings WHERE id = ?').get(bookingId).history_only, 0);
  assert.throws(() => w.db.prepare('UPDATE bookings SET history_only = 2 WHERE id = ?').run(bookingId), /CHECK/);
});

test('a past lesson kept for its charge is never waiting for a report', () => {
  const w = loopDb();
  const old = book(w, -5 * HOUR, { historyOnly: true });
  const normal = book(w, -5 * HOUR);
  const ids = reportsWaiting(w.db, w.master, w.tutorId, now).map((r) => r.bookingId);
  assert.ok(ids.includes(normal.bookingId));
  assert.ok(!ids.includes(old.bookingId));
});

test('the report reminder skips a past lesson kept for its charge', () => {
  const w = loopDb();
  book(w, -2 * HOUR - 90 * 60_000, { historyOnly: true });
  assert.deepEqual(reminderCandidates(w.db, now), []);
  const normal = book(w, -2 * HOUR - 90 * 60_000);
  assert.deepEqual(reminderCandidates(w.db, now).map((c) => c.bookingId), [normal.bookingId]);
});

test('a report cannot be filed for a past lesson kept for its charge', () => {
  const w = loopDb();
  const { bookingId } = book(w, -5 * HOUR, { historyOnly: true });
  const r = fileReport({ db: w.db, master: w.master, now: () => now }, { tutor: w.tutor, bookingId, pdf: null, note: '', marks: [] });
  assert.deepEqual(r, { kind: 'refused', code: 'not-found' });
  assert.equal(reportableBooking(w.db, w.owner, bookingId), 'not-found');
});

test('a lesson kept for its charge is not reminded to the family and gets no prep card', () => {
  const w = loopDb();
  const { bookingId } = book(w, 3 * HOUR, { historyOnly: true });
  assert.deepEqual(familyReminderCandidates(w.db, now), []);
  assert.ok(!upcomingLessons(w.db, w.master, w.tutorId, now).some((c) => c.bookingId === bookingId));
  assert.equal(tutorStudents(w.db, w.tutor, '', now)[0].nextLesson, null);
  assert.deepEqual(cancellableLessons(w.db, w.tutor, w.studentId, now), []);
});

test('its charge stays on the payments views', () => {
  const w = loopDb();
  const { chargeId } = book(w, -5 * HOUR, { historyOnly: true });
  w.db.prepare('UPDATE charges SET amount_agorot = 12000 WHERE id = ?').run(chargeId);
  const balance = tutorPayments(w.db, w.tutor, now).balances.find((b) => b.studentId === w.studentId);
  assert.equal(balance.owedAgorot, 12000);
  assert.equal(familyCharges(w.db, w.studentId, now).dueAgorot, 12000);
});

test('it still shows in the student\'s past lessons', () => {
  const w = loopDb();
  const { bookingId } = book(w, -5 * HOUR, { historyOnly: true });
  assert.deepEqual(familyLessons(w.db, w.master, w.studentId, now).past.map((l) => l.bookingId), [bookingId]);
});

test('a lesson kept for its charge does not take the slot from a family', () => {
  const w = loopDb();
  book(w, 3 * HOUR, { historyOnly: true });
  assert.deepEqual(busyFor(w.db, w.tutorId, iso(0), iso(10 * HOUR), now), []);
  assert.equal(slotTaken(w.db, w.tutorId, iso(3 * HOUR), iso(4 * HOUR), now), false);
});
