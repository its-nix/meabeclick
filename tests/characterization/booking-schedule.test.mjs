import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dataDir = mkdtempSync(join(tmpdir(), 'booking-schedule-'));
process.env.DB_PATH = join(dataDir, 'results.db');
process.env.DATA_DIR = dataDir;

const { handle } = await import('../../src/lib/server/db.ts');
// The calendar guard resolves a feed's host before fetching it. These tests
// mock fetch for made-up hosts, so resolution is answered with a public address.
const { calendarNet } = await import('../../src/lib/server/calendar.ts');
calendarNet.lookup = async () => [{ address: '93.184.216.34', family: 4 }];
const {
  createAccount, createStudent, createTeacher, reserveBooking,
} = await import('../../src/lib/server/entities.ts');
const db = handle();
after(() => {
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});
beforeEach(() => db.exec(`
  DELETE FROM native_lesson_jobs;
  DELETE FROM payment_events;
  DELETE FROM payments;
  DELETE FROM pending_bookings;
  DELETE FROM bookings_v2;
  DELETE FROM enrollments;
  DELETE FROM students_v2;
  DELETE FROM accounts;
  DELETE FROM teachers;
`));

const hour = { start: '2099-03-22T08:00:00.000Z', end: '2099-03-22T08:45:00.000Z' };

function family(label, isSelf = false) {
  const account = createAccount({
    name: label, credential: 'fixture', email: `${label}@example.test`, isSelf,
  });
  return { account, student: child(account, label), actor: { kind: 'account', id: account.id } };
}

function child(account, label) {
  return createStudent({ accountId: account.id, code: label, name: label, credential: 'fixture' });
}

test('one learner cannot reserve overlapping bookings with different tutors', () => {
  const { student } = family('learner');
  const first = createTeacher({ name: 'Tutor A' });
  const second = createTeacher({ name: 'Tutor B' });
  assert.ok(reserveBooking({ studentId: student.id, teacherId: first.id,
    start: '2099-03-22T10:00:00+02:00', end: '2099-03-22T10:45:00+02:00' }));
  assert.equal(reserveBooking({ studentId: student.id, teacherId: second.id, ...hour }), null);
  assert.ok(reserveBooking({ studentId: student.id, teacherId: second.id,
    start: hour.end, end: '2099-03-22T09:30:00.000Z' }));
});

test('tutor and learner reservations reject intervals outside SQLite calendar years', async () => {
  const { slotTaken, slotTakenFor, learnerSlotTaken } = await import('../../src/lib/server/entities.ts');
  const { student } = family('year-limit');
  const teacherId = createTeacher({ name: 'Tutor' }).id;
  const start = '9999-12-31T23:45:00.000Z';
  const end = '+010000-01-01T00:30:00.000Z';
  assert.equal(slotTaken(start, end), true);
  assert.equal(slotTakenFor(teacherId, start, end), true);
  assert.equal(learnerSlotTaken(student.id, start, end), true);
  assert.equal(reserveBooking({ studentId: student.id, teacherId, start, end }), null);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM bookings_v2').get().n, 0);
});

test('a stored booking extending past year 9999 still blocks tutor and learner overlap', async () => {
  const { slotTakenFor, learnerSlotTaken, readBookingsFor } = await import('../../src/lib/server/entities.ts');
  const { student } = family('historical');
  const teacher = createTeacher({ name: 'Tutor' });
  const bookingId = reserveBooking({ studentId: student.id, teacherId: teacher.id, ...hour });
  for (const storedEnd of ['+010000-01-01T00:30:00Z', '9999-12-31T23:30:00-02:00']) {
    db.prepare('UPDATE bookings_v2 SET start=?, "end"=? WHERE id=?')
      .run('9999-12-30T08:00:00Z', storedEnd, bookingId);
    const start = '9999-12-30T09:00:00Z', end = '9999-12-30T09:45:00Z';
    assert.equal(slotTakenFor(teacher.id, start, end), true);
    assert.equal(learnerSlotTaken(student.id, start, end), true);
    assert.equal(readBookingsFor(teacher.id, start, end).length, 1);
    assert.equal(reserveBooking({ studentId: student.id, teacherId: teacher.id, start, end }), null);
    assert.equal(slotTakenFor(teacher.id, hour.start, hour.end), false);
  }
});

test('historical SQLite timestamp separators block both tutor and learner overlap', async () => {
  const { slotTakenFor, learnerSlotTaken } = await import('../../src/lib/server/entities.ts');
  const { student } = family('legacy-spacing');
  const tutor = bookableTutor('Tutor');
  const id = reserveBooking({ studentId: student.id, teacherId: tutor.id, ...hour });
  const update = db.prepare('UPDATE bookings_v2 SET "end"=? WHERE id=?');
  const slot = ['2099-03-22T09:00:00Z', '2099-03-22T09:45:00Z'];
  for (const end of ['2099-03-2308:45:00Z', '2099-03-23  08:45:00Z', '2099-03-23TT08:45:00Z', '2099-03-23 T T 08:45:00Z',
    '2099-03-23\t08:45:00Z', '2099-03-23\n08:45:00Z', '2099-03-23T08:45:00 Z', '2099-03-23T08:45:00.1234  +02:00']) {
    update.run(end, id);
    assert.equal(slotTakenFor(tutor.id, ...slot), true);
    assert.equal(learnerSlotTaken(student.id, ...slot), true);
  }
  for (const end of ['2099-03-23TT', '2099-03-23 T T']) {
    update.run(end, id);
    for (const [start, busy] of [['2099-03-22T23:59:59.999Z', true], ['2099-03-23T00:00:00Z', false]]) {
      const until = '2099-03-23T00:45:00Z';
      assert.equal(slotTakenFor(tutor.id, start, until), busy);
      assert.equal(learnerSlotTaken(student.id, start, until), busy);
    }
  }
});

test('historical SQLite hour 24 ends block both parties until the exact following-day instant', async () => {
  const { slotTakenFor, learnerSlotTaken } = await import('../../src/lib/server/entities.ts');
  const { student } = family('legacy-hour');
  const tutor = bookableTutor('Tutor');
  const id = reserveBooking({ studentId: student.id, teacherId: tutor.id, ...hour });
  const update = db.prepare('UPDATE bookings_v2 SET "end"=? WHERE id=?');
  for (const end of ['2099-03-22T24:15:00.0004Z', '2099-03-22T24:45:00.0004+00:30']) {
    update.run(end, id);
    for (const [start, busy] of [['2099-03-22T09:00:00Z', true], ['2099-03-23T00:15:00Z', true],
      ['2099-03-23T00:15:00.0004Z', false]]) {
      const until = '2099-03-23T01:00:00Z';
      assert.equal(slotTakenFor(tutor.id, start, until), busy);
      assert.equal(learnerSlotTaken(student.id, start, until), busy);
    }
  }
});

test('family actions use the upcoming list’s exact start boundary', async t => {
  const { listUpcomingForAccount, cancelBooking, moveBooking } = await import('../../src/lib/server/booking-schedule.ts');
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(hour.start) });
  const { student, account, actor } = family('action-boundary');
  const tutor = bookableTutor('Tutor');
  const bookingId = reserveBooking({ studentId: student.id, teacherId: tutor.id, durationMin: 45, ...hour });
  const action = { bookingId, accountId: account.id, actor };
  const move = () => moveBooking({ ...action, newStart: hour.end });
  const setStart = db.prepare('UPDATE bookings_v2 SET start=? WHERE id=?');
  assert.deepEqual(listUpcomingForAccount(account.id), []);
  assert.equal(cancelBooking(action).reason, 'started');
  assert.equal((await move()).reason, 'started');
  const future = '2099-03-22T08:00:00.0004Z';
  setStart.run(future, bookingId);
  const [upcoming] = listUpcomingForAccount(account.id);
  assert.equal(upcoming.start, future);
  assert.ok(upcoming.canCancel && upcoming.canMove);
  assert.equal((await move()).ok, true);
  setStart.run(future, bookingId);
  assert.equal(cancelBooking(action).ok, true);
});

test('fractional endpoint ordering preserves overlaps and exact adjacency', async () => {
  const { slotTakenFor, learnerSlotTaken } = await import('../../src/lib/server/entities.ts');
  const { student } = family('fraction');
  const tutor = createTeacher({ name: 'Tutor' });
  const id = reserveBooking({ studentId: student.id, teacherId: tutor.id, ...hour });
  db.prepare('UPDATE bookings_v2 SET "end"=? WHERE id=?').run('2099-03-22T10:45:00.0004000000001+02:00', id);
  const end = '2099-03-22T09:30:00Z';
  for (const [fraction, overlaps] of [['000', true], ['0004', true], ['00040000000010', false], ['001', false]]) {
    const start = '2099-03-22T08:45:00.' + fraction + 'Z';
    assert.equal(slotTakenFor(tutor.id, start, end), overlaps);
    assert.equal(learnerSlotTaken(student.id, start, end), overlaps);
  }
});

test('upcoming lessons interpret timezone-free historical start times as UTC', async () => {
  const { listUpcomingForAccount } = await import('../../src/lib/server/booking-schedule.ts');
  const { account, student } = family('unzoned-list');
  const teacherId = createTeacher({ name: 'Tutor' }).id;
  const id = reserveBooking({ studentId: student.id, teacherId, ...hour });
  const update = db.prepare('UPDATE bookings_v2 SET start=? WHERE id=?');
  for (const start of ['2099-03-22T08:00:00', '2099-03-22TT08:00:00', '2099-03-22T10:00:00+02:00']) {
    update.run(start, id);
    assert.equal(listUpcomingForAccount(account.id)[0].start, hour.start);
  }
});

test('upcoming lessons include expanded years and sort their starts as instants', async () => {
  const { listUpcomingForAccount } = await import('../../src/lib/server/booking-schedule.ts');
  const { account, student } = family('expanded-list');
  const teacherId = createTeacher({ name: 'Tutor' }).id;
  const book = () => reserveBooking({ studentId: student.id, teacherId, ...hour });
  const far = book();
  db.prepare('UPDATE bookings_v2 SET start=?, "end"=? WHERE id=?')
    .run('+010000-01-01T00:00:00Z', '+010000-01-01T00:45:00Z', far);
  const near = book();
  assert.deepEqual(listUpcomingForAccount(account.id).map(b => b.bookingId), [near, far]);
});

function bookableTutor(name) {
  const tutor = createTeacher({ name });
  db.prepare("UPDATE teachers SET calendar_id = ?, busy_ics = 'http://127.0.0.1:1/test.ics' WHERE id = ?")
    .run(`${name}@example.test`, tutor.id);
  return tutor;
}

function enrollment(student, tutor) {
  return Number(db.prepare('INSERT INTO enrollments (student_id, teacher_id, subject) VALUES (?, ?, ?)').run(
    student.id, tutor.id, 'מתמטיקה',
  ).lastInsertRowid);
}

test('preview and move reject an unrepresentable lesson or calendar window', async () => {
  const { previewAssignment, moveBooking } = await import('../../src/lib/server/booking-schedule.ts');
  const { student, account, actor } = family('boundary');
  const tutor = bookableTutor('boundary tutor');
  const bookingId = reserveBooking({ studentId: student.id, teacherId: tutor.id, ...hour });
  // The first lesson end overflows. The second fits, but its calendar margin overflows.
  for (const start of ['+275760-09-13T00:00:00.000Z', '+275760-09-12T12:00:00.000Z']) {
    assert.equal(await previewAssignment({ studentId: student.id, accountId: account.id,
      durationMin: 45, mode: 'online', start }), null);
    assert.deepEqual(await moveBooking({ bookingId, accountId: account.id, actor, newStart: start }),
      { ok: false, reason: 'not-allowed' });
  }
  assert.equal(db.prepare('SELECT start FROM bookings_v2 WHERE id=?').get(bookingId).start, hour.start);
});

test('assignment preview rejects a start that rounding would make available', async () => {
  const { previewAssignment } = await import('../../src/lib/server/booking-schedule.ts');
  const { student, account } = family('fractional-preview');
  const tutor = bookableTutor('Tutor');
  enrollment(student, tutor);
  const id = reserveBooking({ studentId: student.id, teacherId: tutor.id,
    start: hour.end, end: '2099-03-22T09:30:00Z' });
  db.prepare('UPDATE bookings_v2 SET start=? WHERE id=?').run('2099-03-22T08:45:00.0003Z', id);
  const input = { studentId: student.id, accountId: account.id, durationMin: 45, mode: 'online' };
  assert.equal((await previewAssignment({ ...input, start: hour.start })).teacherId, tutor.id);
  assert.equal(await previewAssignment({ ...input, start: '2099-03-22T08:00:00.0004Z' }), null);
});

test('preview chooses the same continuity tutor as checkout', async () => {
  const { previewAssignment } = await import('../../src/lib/server/booking-schedule.ts');
  const { bookingCandidates } = await import('../../src/lib/server/tutor-candidates.ts');
  const { assignTutor } = await import('../../src/lib/server/tutor-assign.ts');
  const { account, student } = family('learner');
  bookableTutor('first');
  const tutor = bookableTutor('continuity');
  enrollment(student, tutor);
  const input = { studentId: student.id, accountId: account.id, start: hour.start, durationMin: 45, mode: 'online' };
  const checkout = assignTutor(
    bookingCandidates({ email: account.email, name: student.name, subject: 'מתמטיקה' }),
    hour.start, hour.end, new Map(),
  );
  assert.deepEqual(await previewAssignment(input), {
    teacherId: checkout.tutor.id, teacherName: tutor.name, continuity: true,
  });

  const { student: other } = family('other');
  reserveBooking({ studentId: other.id, teacherId: tutor.id, ...hour });
  assert.equal(await previewAssignment(input), null, 'checkout never substitutes another tutor for continuity');
});

test('cancel hides another account’s booking', async () => {
  const { cancelBooking } = await import('../../src/lib/server/booking-schedule.ts');
  const { student } = family('owner');
  const { account, actor } = family('other');
  const bookingId = reserveBooking({ studentId: student.id, ...hour });
  assert.deepEqual(cancelBooking({ bookingId, accountId: account.id, actor }), { ok: false, reason: 'not-found' });
  assert.equal(db.prepare('SELECT status FROM bookings_v2 WHERE id = ?').get(bookingId).status, 'confirmed');
});

test('cancel voids unclaimed owed charges with an audit row, keeps paid and claimed charges for review, and cancels prep', async () => {
  const { cancelBooking } = await import('../../src/lib/server/booking-schedule.ts');
  const { enqueueNativeLesson, getNativeLessonJob } = await import('../../src/lib/server/native-learning/jobs.ts');
  const { account, student, actor } = family('payer');
  const bookingId = reserveBooking({ studentId: student.id, ...hour });
  const paidBookingId = reserveBooking({
    studentId: student.id, start: hour.end, end: '2099-03-22T09:30:00.000Z',
  });
  const claimedBookingId = reserveBooking({
    studentId: student.id, start: '2099-03-22T09:30:00.000Z', end: '2099-03-22T11:00:00.000Z',
  });
  const charge = db.prepare(`INSERT INTO payments
    (account_id, student_id, booking_id, date, kind, amount_agorot, status, claimed_at)
    VALUES (?, ?, ?, '2099-03-22', 'single', 12000, ?, ?)`);
  const owedId = Number(charge.run(account.id, student.id, bookingId, 'owed', null).lastInsertRowid);
  const paidId = Number(charge.run(account.id, student.id, paidBookingId, 'paid', null).lastInsertRowid);
  const claimedId = Number(charge.run(account.id, student.id, claimedBookingId, 'owed', hour.start).lastInsertRowid);
  const otherId = Number(charge.run(account.id, student.id, null, 'owed', null).lastInsertRowid);
  enqueueNativeLesson({ bookingId, studentId: student.id });

  const request = { bookingId, accountId: account.id, actor };
  assert.deepEqual(cancelBooking(request), { ok: true, voidedChargeIds: [owedId], paidChargeIdsNeedingReview: [] });
  assert.deepEqual(cancelBooking({ ...request, bookingId: paidBookingId }),
    { ok: true, voidedChargeIds: [], paidChargeIdsNeedingReview: [paidId] });
  assert.deepEqual(cancelBooking({ ...request, bookingId: claimedBookingId }),
    { ok: true, voidedChargeIds: [], paidChargeIdsNeedingReview: [claimedId] });
  const charges = db.prepare('SELECT id, status, claimed_at FROM payments ORDER BY id').all();
  assert.deepEqual(charges.map(row => [row.id, row.status, row.claimed_at]), [
    [owedId, 'void', null], [paidId, 'paid', null], [claimedId, 'owed', hour.start], [otherId, 'owed', null],
  ]);
  const events = db.prepare('SELECT payment_id, from_status, to_status, source FROM payment_events ORDER BY id').all();
  assert.deepEqual(events.map(e => [e.payment_id, e.from_status, e.to_status, e.source]), [[owedId, 'owed', 'void', 'family']]);
  assert.equal(getNativeLessonJob(bookingId).state, 'cancelled');
  assert.deepEqual(cancelBooking(request), { ok: false, reason: 'already-cancelled' });
});

test('upcoming lessons cover all of the payer’s learners with per-booking action flags', async () => {
  const { listUpcomingForAccount } = await import('../../src/lib/server/booking-schedule.ts');
  const { account, student } = family('family');
  const sibling = child(account, 'sibling');
  const { student: other } = family('other');
  const cancelled = reserveBooking({ studentId: student.id, ...hour, mode: 'in_person' });
  db.prepare("UPDATE bookings_v2 SET status = 'cancelled' WHERE id = ?").run(cancelled);
  const confirmed = reserveBooking({ studentId: sibling.id, ...hour, mode: 'online' });
  reserveBooking({ studentId: other.id, ...hour });
  reserveBooking({ studentId: sibling.id, start: '2000-01-01T08:00:00Z', end: '2000-01-01T08:45:00Z' });

  assert.deepEqual(listUpcomingForAccount(account.id).map(row => [
    row.bookingId, row.studentId, row.mode, row.status, row.durationMin, row.canCancel, row.canMove,
  ]), [
    [cancelled, student.id, 'in-person', 'cancelled', 45, false, false],
    [confirmed, sibling.id, 'online', 'confirmed', 45, true, true],
  ]);

  // The teacher's Meet room is offered only for an online lesson, and only when it is a safe https link.
  const room = 'https://meet.google.com/aaa-bbbb-ccc';
  const rooms = () => Object.fromEntries(listUpcomingForAccount(account.id).map(row => [row.bookingId, row.meetUrl]));
  const tutor = db.prepare("INSERT INTO teachers (name, active) VALUES ('Room tutor', 1)").run().lastInsertRowid;
  db.prepare('UPDATE bookings_v2 SET teacher_id = ? WHERE id IN (?, ?)').run(tutor, cancelled, confirmed);
  db.prepare('UPDATE teachers SET meet_url = ?').run(room);
  assert.deepEqual(rooms(), { [cancelled]: null, [confirmed]: room });
  db.prepare('UPDATE teachers SET meet_url = ?').run('http://insecure.example/room');
  assert.deepEqual(rooms(), { [cancelled]: null, [confirmed]: null });
});

const later = { start: '2099-03-23T08:00:00.000Z', end: '2099-03-23T08:45:00.000Z' };

test('move keeps the free tutor, ignores its own reservation, and refreshes queued prep', async () => {
  const { moveBooking } = await import('../../src/lib/server/booking-schedule.ts');
  const { enqueueNativeLesson, getNativeLessonJob } = await import('../../src/lib/server/native-learning/jobs.ts');
  const { student, account, actor } = family('learner');
  const tutor = createTeacher({ name: 'Tutor' });
  const bookingId = reserveBooking({ studentId: student.id, teacherId: tutor.id, ...hour });
  enqueueNativeLesson({ bookingId, studentId: student.id });
  const newStart = '2099-03-22T08:30:00.000Z';
  assert.deepEqual(await moveBooking({ bookingId, accountId: account.id, actor, newStart }),
    { ok: true, bookingId, start: newStart, teacherId: tutor.id });
  const row = db.prepare('SELECT start, "end", status FROM bookings_v2 WHERE id = ?').get(bookingId);
  assert.deepEqual({ ...row }, { start: newStart, end: '2099-03-22T09:15:00.000Z', status: 'confirmed' });
  assert.equal(getNativeLessonJob(bookingId).snapshot.start, newStart);
});

test('a move offers only in-window slots for a calendar-mode tutor', async t => {
  const { moveAvailability } = await import('../../src/lib/server/booking-schedule.ts');
  const { buildBookingWindow, ilMinutesToUTC } = await import('../../src/lib/server/tutor-slots.ts');
  const { account, student, actor } = family('windowed');
  const tutor = bookableTutor('Windowed');
  db.prepare("UPDATE teachers SET availability_source = 'calendar', busy_ics = ? WHERE id = ?")
    .run('https://calendar.example.test/windows', tutor.id);
  enrollment(student, tutor);
  const bookingId = reserveBooking({ studentId: student.id, teacherId: tutor.id, ...hour });
  const day = buildBookingWindow().days.find(d => d.getUTCDay() !== 6); // a weekday, so a tutor on weekly hours has hours that day
  const ics = (...events) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...events.flat(), 'END:VCALENDAR'].join('\r\n');
  const stamp = ms => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, '');
  const winStart = ilMinutesToUTC(day, 10 * 60), winEnd = ilMinutesToUTC(day, 12 * 60);
  t.mock.method(globalThis, 'fetch', async () => new Response(ics([
    'BEGIN:VEVENT', 'UID:window@test', `DTSTART:${stamp(winStart)}`, `DTEND:${stamp(winEnd)}`,
    'SUMMARY:זמין להוראה', 'END:VEVENT',
  ])));
  const result = await moveAvailability({ bookingId, accountId: account.id, actor });
  assert.ok(result.ok);
  assert.ok(result.slots.length > 0, 'the tagged window offers slots');
  for (const slot of result.slots) {
    assert.ok(Date.parse(slot.start) >= winStart && Date.parse(slot.end) <= winEnd, `${slot.start} is outside the window`);
  }
});

test('moving a booking updates its failed draft snapshot without refreshing the failure age', async () => {
  const { moveBooking } = await import('../../src/lib/server/booking-schedule.ts');
  const { enqueueNativeLesson, getNativeLessonJob } = await import('../../src/lib/server/native-learning/jobs.ts');
  const { student, account, actor } = family('failed-draft-move');
  const tutor = bookableTutor('Tutor');
  const bookingId = reserveBooking({ studentId: student.id, teacherId: tutor.id, ...hour });
  enqueueNativeLesson({ bookingId, studentId: student.id });
  const failedAt = '2026-11-30T12:00:00.000Z';
  db.prepare("UPDATE native_lesson_jobs SET state='failed',error_code='engine-failed',updated_at=? WHERE booking_id=?").run(failedAt, bookingId);
  const newStart = '2099-03-22T08:30:00.000Z';
  assert.equal((await moveBooking({ bookingId, accountId: account.id, actor, newStart })).ok, true);
  const job = getNativeLessonJob(bookingId);
  assert.equal(job.snapshot.start, newStart);
  assert.equal(job.updatedAt, failedAt);
  assert.equal(job.errorCode, 'engine-failed');
});

test('an overlapping move excludes only the original Google calendar occurrence', async t => {
  const { moveBooking } = await import('../../src/lib/server/booking-schedule.ts');
  const { account, student, actor } = family('external-calendar');
  const teacher = createTeacher({ name: 'Tutor' });
  const bookingId = reserveBooking({ studentId: student.id, teacherId: teacher.id, ...hour });
  db.prepare('UPDATE bookings_v2 SET calendar_event_id=? WHERE id=?').run('lesson123', bookingId);
  const event = uid => ['BEGIN:VEVENT', 'UID:' + uid, 'DTSTART:20990322T080000Z',
    'DTEND:20990322T084500Z', 'END:VEVENT'];
  t.mock.method(globalThis, 'fetch', async url => new Response(['BEGIN:VCALENDAR', 'VERSION:2.0',
    ...event('lesson123@google.com'), ...(url.endsWith('/both') ? event('unrelated@google.com') : []),
    'END:VCALENDAR'].join('\r\n')));
  const feed = db.prepare('UPDATE teachers SET busy_ics=? WHERE id=?');
  const input = { bookingId, accountId: account.id, actor, newStart: '2099-03-22T08:30:00.000Z' };
  feed.run('https://calendar.example.test/both', teacher.id);
  assert.deepEqual(await moveBooking(input), { ok: false, reason: 'slot-taken' });
  feed.run('https://calendar.example.test/own', teacher.id);
  assert.deepEqual(await moveBooking(input), { ok: true, bookingId, start: input.newStart, teacherId: teacher.id });
  const second = { ...input, newStart: '2099-03-22T08:15:00.000Z' };
  assert.deepEqual(await moveBooking(second), { ok: true, bookingId, start: second.newStart, teacherId: teacher.id });
});

test('consecutive moves exclude only the linked instance in a recurring feed', async t => {
  const { moveBooking } = await import('../../src/lib/server/booking-schedule.ts');
  const { account, student, actor } = family('recurring-calendar');
  const tutor = bookableTutor('Tutor');
  const bookingId = reserveBooking({ studentId: student.id, teacherId: tutor.id, ...hour });
  db.prepare('UPDATE bookings_v2 SET calendar_event_id=? WHERE id=?').run('recurring123', bookingId);
  db.prepare('UPDATE teachers SET busy_ics=? WHERE id=?').run('https://calendar.example.test/recurring', tutor.id);
  t.mock.method(globalThis, 'fetch', async () => new Response(['BEGIN:VCALENDAR', 'VERSION:2.0',
    'BEGIN:VEVENT', 'UID:recurring123@google.com', 'DTSTART:20990322T080000Z', 'DTEND:20990322T084500Z',
    'RRULE:FREQ=DAILY;COUNT=2', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n')));
  const move = newStart => moveBooking({ bookingId, accountId: account.id, actor, newStart });
  for (const start of ['2099-03-22T08:30:00.000Z', '2099-03-22T08:15:00.000Z']) {
    assert.deepEqual(await move(start), { ok: true, bookingId, start, teacherId: tutor.id });
  }
  assert.deepEqual(await move('2099-03-23T08:15:00.000Z'), { ok: false, reason: 'slot-taken' });
});

test('move rejects a requested instant between milliseconds without changing the booking', async () => {
  const { moveBooking } = await import('../../src/lib/server/booking-schedule.ts');
  const { account, student, actor } = family('fractional-request');
  const tutor = bookableTutor('Tutor');
  const bookingId = reserveBooking({ studentId: student.id, teacherId: tutor.id, ...hour });
  const move = newStart => moveBooking({ bookingId, accountId: account.id, actor, newStart });
  for (const start of ['2099-03-22T08:00:00.0004Z', '2099-03-22T10:15:00.1230001+02:00']) {
    assert.deepEqual(await move(start), { ok: false, reason: 'not-allowed' });
    assert.equal(db.prepare('SELECT start FROM bookings_v2 WHERE id=?').get(bookingId).start, hour.start);
  }
  assert.deepEqual(await move('2099-03-22T10:00:00.0000+02:00'),
    { ok: true, bookingId, start: hour.start, teacherId: tutor.id });
});

test('a legacy duration must fit whole milliseconds before a move can use an adjacent slot', async () => {
  const { listUpcomingForAccount, moveBooking } = await import('../../src/lib/server/booking-schedule.ts');
  const { account, student, actor } = family('legacy-duration');
  const teacherId = bookableTutor('Tutor').id;
  const bookingId = reserveBooking({ studentId: student.id, teacherId, ...hour });
  reserveBooking({ studentId: student.id, teacherId, start: '2099-03-22T09:45:00Z', end: '2099-03-22T10:30:00Z' });
  const start = '2099-03-22T08:00:00.0004Z';
  const end = '2099-03-22T08:45:00.0008Z';
  const update = db.prepare('UPDATE bookings_v2 SET duration=NULL, start=?, "end"=? WHERE id=?');
  update.run(start, end, bookingId);
  const move = () => moveBooking({ bookingId, accountId: account.id, actor, newStart: '2099-03-22T09:00:00Z' });
  assert.deepEqual(await move(), { ok: false, reason: 'not-allowed' });
  assert.equal(listUpcomingForAccount(account.id)[0].canMove, false);
  assert.deepEqual({ ...db.prepare('SELECT start, "end" FROM bookings_v2 WHERE id=?').get(bookingId) }, { start, end });
  update.run(start, '2099-03-22T08:45:00.000400Z', bookingId);
  assert.equal((await move()).ok, true);
  assert.equal(db.prepare('SELECT "end" FROM bookings_v2 WHERE id=?').get(bookingId).end, '2099-03-22T09:45:00.000Z');
});

test('moving a fractional stored start to the millisecond updates the booking', async () => {
  const { moveBooking } = await import('../../src/lib/server/booking-schedule.ts');
  const { account, student, actor } = family('fractional-move');
  const tutor = bookableTutor('Tutor');
  const bookingId = reserveBooking({ studentId: student.id, teacherId: tutor.id, durationMin: 45, ...hour });
  db.prepare('UPDATE bookings_v2 SET start=? WHERE id=?').run('2099-03-22T08:00:00.0004Z', bookingId);
  assert.deepEqual(await moveBooking({ bookingId, accountId: account.id, actor, newStart: hour.start }),
    { ok: true, bookingId, start: hour.start, teacherId: tutor.id });
  assert.equal(db.prepare('SELECT start FROM bookings_v2 WHERE id=?').get(bookingId).start, hour.start);
});

test('move falls back to the continuity tutor and preserves the review draft', async () => {
  const { moveBooking } = await import('../../src/lib/server/booking-schedule.ts');
  const { enqueueNativeLesson, getNativeLessonJob } = await import('../../src/lib/server/native-learning/jobs.ts');
  const { account, student, actor } = family('learner');
  const { student: other } = family('other');
  const original = createTeacher({ name: 'Original' });
  const continuity = bookableTutor('Continuity');
  const enrollmentId = enrollment(student, continuity);
  const bookingId = reserveBooking({ studentId: student.id, teacherId: original.id, enrollmentId, ...hour });
  reserveBooking({ studentId: other.id, teacherId: original.id, ...later });
  enqueueNativeLesson({ bookingId, studentId: student.id });
  const bundle = { authored: 'fixture' };
  db.prepare("UPDATE native_lesson_jobs SET state = 'review', bundle = ? WHERE booking_id = ?")
    .run(JSON.stringify(bundle), bookingId);

  assert.deepEqual(await moveBooking({ bookingId, accountId: account.id, actor, newStart: later.start }),
    { ok: true, bookingId, start: later.start, teacherId: continuity.id });
  const job = getNativeLessonJob(bookingId);
  assert.equal(job.state, 'review');
  assert.deepEqual(job.bundle, bundle);
  assert.equal(job.snapshot.start, later.start);
  assert.equal(job.snapshot.teacherId, original.id);
});

test('a learner conflict with a different tutor leaves the original booking and prep intact', async () => {
  const { moveBooking } = await import('../../src/lib/server/booking-schedule.ts');
  const { enqueueNativeLesson, getNativeLessonJob } = await import('../../src/lib/server/native-learning/jobs.ts');
  const { student, account, actor } = family('learner');
  const first = createTeacher({ name: 'Tutor A' });
  const second = createTeacher({ name: 'Tutor B' });
  const bookingId = reserveBooking({ studentId: student.id, teacherId: first.id, ...hour });
  reserveBooking({ studentId: student.id, teacherId: second.id, ...later });
  enqueueNativeLesson({ bookingId, studentId: student.id });

  assert.deepEqual(await moveBooking({ bookingId, accountId: account.id, actor, newStart: later.start }),
    { ok: false, reason: 'slot-taken' });
  const row = db.prepare('SELECT start, "end", teacher_id FROM bookings_v2 WHERE id = ?').get(bookingId);
  assert.deepEqual({ ...row }, { ...hour, teacher_id: first.id });
  assert.equal(getNativeLessonJob(bookingId).snapshot.start, hour.start);
});

test('bookings API scopes reads and denies child mutations while allowing a self-payer', async () => {
  const { startServer } = await import('./harness.mjs');
  const { DatabaseSync } = await import('node:sqlite');
  const { createHmac } = await import('node:crypto');
  const { baseUrl, dbPath, stop } = await startServer();
  const app = new DatabaseSync(dbPath);
  try {
    const account = app.prepare('INSERT INTO accounts (name, credential, created_at, is_self) VALUES (?, ?, ?, ?)');
    const student = app.prepare('INSERT INTO students_v2 (name, code, credential, created_at, account_id) VALUES (?, ?, ?, ?, ?)');
    const booking = app.prepare('INSERT INTO bookings_v2 (student_id, start, "end", at) VALUES (?, ?, ?, ?)');
    const parentId = account.run('Family', 'fixture', hour.start, 0).lastInsertRowid;
    const selfId = account.run('Adult', 'fixture', hour.start, 1).lastInsertRowid;
    const childId = student.run('Child', 'child', 'fixture', hour.start, parentId).lastInsertRowid;
    const siblingId = student.run('Sibling', 'sibling', 'fixture', hour.start, parentId).lastInsertRowid;
    const adultId = student.run('Adult', 'adult', 'fixture', hour.start, selfId).lastInsertRowid;
    const childBooking = Number(booking.run(childId, hour.start, hour.end, hour.start).lastInsertRowid);
    const siblingBooking = Number(booking.run(siblingId, hour.start, hour.end, hour.start).lastInsertRowid);
    const adultBooking = Number(booking.run(adultId, hour.start, hour.end, hour.start).lastInsertRowid);

    const session = (kind, id) => {
      const payload = `u.${kind}.${id}.${Date.now() + 60_000}`;
      const signature = createHmac('sha256', 'test-secret-not-a-real-one').update(payload).digest('base64url');
      return `maab_family=${payload}.${signature}`;
    };
    const url = `${baseUrl}/api/bookings`;
    const get = (cookie) => fetch(url, { headers: { Cookie: cookie } });
    const post = (cookie, bookingId, change = { action: 'cancel' }) => fetch(url, {
      method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...change, bookingId }),
    });

    assert.equal((await fetch(url)).status, 401);
    const parent = session('a', parentId);
    const childSession = session('s', childId);
    const adult = session('s', adultId);
    assert.deepEqual((await (await get(parent)).json()).bookings.map(b => b.bookingId), [childBooking, siblingBooking]);
    const childView = (await (await get(childSession)).json()).bookings;
    assert.deepEqual(childView.map(b => [b.bookingId, b.canCancel, b.canMove]), [[childBooking, false, false]]);
    assert.equal((await post(childSession, childBooking)).status, 403);
    assert.equal((await post(childSession, childBooking, { action: 'move', newStart: later.start })).status, 403);
    assert.equal((await post(parent, childBooking, { action: 'move', newStart: 'tomorrow' })).status, 400);
    const moved = await post(parent, childBooking, { action: 'move', newStart: later.start });
    assert.equal(moved.status, 200);
    assert.equal((await moved.json()).start, later.start);
    assert.equal((await post(parent, adultBooking)).status, 404);
    assert.deepEqual((await (await get(adult)).json()).bookings.map(b => b.bookingId), [adultBooking]);
    const cancelled = await post(adult, adultBooking);
    assert.equal(cancelled.status, 200);
    assert.deepEqual(await cancelled.json(), { ok: true, voidedChargeIds: [], paidChargeIdsNeedingReview: [] });
  } finally {
    app.close();
    await stop();
  }
});
