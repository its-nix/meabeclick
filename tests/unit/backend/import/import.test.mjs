// The one-time import of the old database: people, trees, future lessons and open balances, all or nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../../../frontend/lib/server/db.ts';
import { masterTree } from '../../../../frontend/lib/server/master.ts';
import { getStudent, studentsForEmail } from '../../../../frontend/lib/server/accounts.ts';
import { readTutorCalendar } from '../../../../frontend/lib/server/booking/tutor-calendar.ts';
import { readStudentTree } from '../../../../frontend/lib/server/tree-store.ts';
import { reportsWaiting } from '../../../../frontend/lib/server/prep/lessons.ts';
import { importOldDatabase } from '../../../../frontend/lib/server/import/import.ts';
import { BUSY_ICS, MEET_URL, NOW, oldDatabase, sourceOwed } from './old-db-fixture.mjs';

const master = masterTree();
const run = (old = oldDatabase(), { fixes = {}, dryRun = false, target = openDatabase(':memory:') } = {}) =>
  ({ old, target, report: importOldDatabase(old, target, master, { fixes, now: NOW, dryRun }) });
const n = (db, sql, ...args) => Number(Object.values(db.prepare(sql).get(...args))[0]);
const newStudent = (r, oldId) => r.report.idMap.students[String(oldId)];
const chargeFor = (db, oldBooking, r) => db.prepare(`SELECT c.* FROM charges c JOIN bookings b ON b.id = c.booking_id
  WHERE b.student_id = ? AND b.start = ?`).get(newStudent(r, oldBooking.student), oldBooking.start);

test('tutors arrive with their calendars and roles', () => {
  const r = run();
  assert.equal(r.report.written, true);
  assert.equal(n(r.target, 'SELECT COUNT(*) FROM tutors'), 2);
  const ownerId = r.report.idMap.tutors['1'];
  assert.deepEqual({ ...r.target.prepare('SELECT email, role FROM tutors WHERE id = ?').get(ownerId) }, { email: 'owner@example.com', role: 'owner' });
  const cal = readTutorCalendar(r.target, ownerId);
  assert.deepEqual(cal.busyIcs, BUSY_ICS);
  assert.equal(cal.meetUrl, MEET_URL);
  assert.equal(cal.availabilitySource, 'calendar');
  assert.equal(cal.calendarId, 'lessons-owner@group.calendar.google.com');
  assert.equal(r.report.notes['tutor-skipped'], 1);
  assert.equal(r.report.idMap.tutors['3'], undefined);
});

test('siblings share their payer email and each gets a tree', () => {
  const r = run();
  assert.deepEqual(studentsForEmail(r.target, 'parent@example.com').map(s => s.id).sort(), [newStudent(r, 1), newStudent(r, 2)].sort());
  for (const id of [1, 2]) assert.equal(n(r.target, 'SELECT COUNT(*) FROM student_trees WHERE student_id = ?', newStudent(r, id)), 1);
  assert.equal(getStudent(r.target, newStudent(r, 2)).grade, 4);
  assert.equal(r.target.prepare('SELECT phone FROM students WHERE id = ?').get(newStudent(r, 1)).phone, '0500000000');
});

test('a high-school student keeps their level and their own email', () => {
  const r = run();
  const s = getStudent(r.target, newStudent(r, 3));
  assert.equal(s.grade, 11);
  assert.deepEqual(s.levels, [4]);
  assert.deepEqual(s.emails, [{ email: 'family2@example.com', isPayer: true }, { email: 'kid@example.com', isPayer: false }]);
  assert.equal(s.tutorId, r.report.idMap.tutors['1']);
  assert.equal(r.report.notes['second-email-dropped'], 1);
  assert.equal(r.report.counts.secondEmails, 1);
});

test('the tree is seeded from the old statuses, corrections applied', () => {
  const r = run();
  const tree = readStudentTree(r.target, newStudent(r, 1), master);
  const events = tree.events.map(e => ({ key: e.nodeKey, color: e.color, source: e.source, ref: e.ref, at: e.at }));
  assert.deepEqual(events.find(e => e.key === 'g7.num.powers.natural'),
    { key: 'g7.num.powers.natural', color: 'green', source: 'import', ref: 'old-status:2', at: '2026-11-08T10:00:00.000Z' });
  assert.equal(tree.computed.skills['g7.num.powers.natural'].color, 'green');
  assert.equal(tree.computed.skills['g7.num.powers.sqrt'].color, 'red');
  assert.equal(tree.computed.skills['g7.num.signed.concept'].color, 'yellow');
  // The correction (event 6) replaced "independent" (event 5): yellow, at the corrected value's time.
  assert.deepEqual(events.find(e => e.key === 'g7.num.signed.concept'),
    { key: 'g7.num.signed.concept', color: 'yellow', source: 'import', ref: 'old-status:6', at: '2026-11-12T10:00:00.000Z' });
  assert.equal(events.find(e => e.key === 'g7.num.powers.order'), undefined);
  assert.equal(events.find(e => e.key === 'g7.num.signed.addsub'), undefined);
  assert.equal(events.length, 3);
  assert.equal(r.report.notes['skill-hidden'], 1);
  assert.equal(r.report.counts.treeEvents, 3);
});

test('every owed agora arrives exactly once', () => {
  const r = run();
  const owed = sourceOwed(r.old);
  const sum = status => n(r.target, 'SELECT COALESCE(SUM(amount_agorot), 0) FROM charges WHERE status = ?', status);
  assert.equal(sum('owed') + sum('claimed'), owed);
  assert.equal(r.report.source.owedAgorot, owed);
  assert.equal(r.report.counts.owedAgorot + r.report.counts.claimedAgorot, owed);
  assert.equal(n(r.target, 'SELECT COUNT(*) FROM bookings WHERE start = ?', '2026-12-24T15:00:00.000Z'), 0);
  assert.equal(n(r.target, 'SELECT COUNT(*) FROM charges'), 4);
});

test('a future lesson already paid stays paid', () => {
  const r = run();
  const c = chargeFor(r.target, { student: 1, start: '2026-12-22T15:00:00.000Z' }, r);
  assert.equal(c.status, 'paid');
  assert.equal(c.amount_agorot, 18000);
  assert.equal(n(r.target, 'SELECT COUNT(*) FROM charges WHERE booking_id = ?', c.booking_id), 1);
  assert.equal(r.report.counts.paidFutureAgorot, 18000);
});

test('a claimed charge stays claimed', () => {
  const r = run();
  const c = chargeFor(r.target, { student: 3, start: '2026-12-23T16:00:00.000Z' }, r);
  assert.equal(c.status, 'claimed');
  assert.equal(c.amount_agorot, 12000);
  assert.equal(c.claimed_at, '2026-12-18T09:00:00.000Z');
  assert.equal(r.report.counts.claimedAgorot, 12000);
});

test('past unpaid lessons keep their date and wait for nothing', () => {
  const r = run();
  const noa = newStudent(r, 2);
  const rows = r.target.prepare('SELECT id, start, "end", minutes, mode, history_only FROM bookings WHERE student_id = ? ORDER BY start').all(noa)
    .map(b => ({ ...b }));
  assert.deepEqual(rows.map(b => [b.start, b.end, b.minutes, b.history_only]), [
    ['2026-12-10T14:00:00.000Z', '2026-12-10T15:30:00.000Z', 90, 1],
    ['2026-12-15T15:00:00.000Z', '2026-12-15T16:30:00.000Z', 90, 1],
  ]);
  assert.equal(rows[1].mode, 'in_person');
  assert.equal(n(r.target, 'SELECT amount_agorot FROM charges WHERE booking_id = ?', rows[0].id), 17000);
  assert.equal(r.report.counts.pastChargedLessons, 2);
  const tali = r.report.idMap.tutors['2'];
  assert.deepEqual(reportsWaiting(r.target, master, tali, NOW), []);
});

test('a manual payment in summer starts at 16:00 Israel summer time', () => {
  const r = run(oldDatabase({ extra: db => db.exec(`INSERT INTO payments (id, student_id, booking_id, date, kind, amount_agorot, status)
    VALUES (7, 2, NULL, '2026-07-01', 'triple', 25000, 'owed')`) }));
  const b = r.target.prepare('SELECT start, minutes FROM bookings WHERE student_id = ? AND start LIKE ?').get(newStudent(r, 2), '2026-07-01%');
  assert.deepEqual({ ...b }, { start: '2026-07-01T13:00:00.000Z', minutes: 135 });
});

test('a cancelled lesson is not imported', () => {
  const r = run();
  assert.equal(n(r.target, "SELECT COUNT(*) FROM bookings WHERE start >= '2026-12-24'"), 0);
  assert.equal(r.report.counts.futureBookings, 2);
  // the paid past lesson is history the spec leaves behind
  assert.equal(n(r.target, "SELECT COUNT(*) FROM bookings WHERE start LIKE '2026-12-01%'"), 0);
});

test('a future lesson keeps its calendar event', () => {
  const r = run();
  const one = r.target.prepare('SELECT calendar_id, calendar_event_id, mode, phone, contact_email, tutor_id, history_only FROM bookings WHERE start = ?')
    .get('2026-12-22T15:00:00.000Z');
  assert.deepEqual({ ...one }, {
    calendar_id: 'lessons-tutor@group.calendar.google.com', calendar_event_id: 'evt-1', mode: 'online', phone: '0500000000',
    contact_email: 'parent@example.com', tutor_id: r.report.idMap.tutors['2'], history_only: 0,
  });
  const two = r.target.prepare('SELECT calendar_id, calendar_event_id, mode FROM bookings WHERE start = ?').get('2026-12-23T16:00:00.000Z');
  assert.deepEqual({ ...two }, { calendar_id: 'lessons-owner@group.calendar.google.com', calendar_event_id: 'evt-2', mode: 'online' });
  assert.equal(r.report.notes['mode-missing'], 1);
});

test('the import refuses a database that already has tutors or students', () => {
  const r = run();
  const before = ['tutors', 'students', 'bookings', 'charges', 'tree_events'].map(t => n(r.target, `SELECT COUNT(*) FROM ${t}`));
  assert.throws(() => importOldDatabase(oldDatabase(), r.target, master, { fixes: {}, now: NOW, dryRun: false }), /target is not empty/);
  assert.throws(() => importOldDatabase(oldDatabase(), r.target, master, { fixes: {}, now: NOW, dryRun: true }), /target is not empty/);
  assert.deepEqual(['tutors', 'students', 'bookings', 'charges', 'tree_events'].map(t => n(r.target, `SELECT COUNT(*) FROM ${t}`)), before);
});

test('a problem that would lose someone blocks the whole run', () => {
  const broken = () => oldDatabase({ extra: db => db.exec("UPDATE students_v2 SET name = 'Danatestname' WHERE id = 1") });
  const r = run(broken());
  assert.deepEqual(r.report.blocking, [{ code: 'student-name', oldId: 1 }]);
  assert.equal(r.report.written, false);
  assert.equal(n(r.target, 'SELECT COUNT(*) FROM students'), 0);
  assert.equal(n(r.target, 'SELECT COUNT(*) FROM tutors'), 0);
  const fixed = run(broken(), { fixes: { students: { 1: { firstName: 'Dana', lastName: 'Testname' } } } });
  assert.equal(fixed.report.written, true);
  assert.equal(getStudent(fixed.target, newStudent(fixed, 1)).firstName, 'Dana');
});

test('each kind of blocking problem is reported by its old id', () => {
  const r = run(oldDatabase({ extra: db => db.exec(`
    UPDATE learner_intake SET grade = 'לא ידוע' WHERE student_id = 2;
    UPDATE accounts SET email = 'not an email' WHERE id = 2;
    UPDATE enrollments SET teacher_id = 4 WHERE id = 1;
    UPDATE bookings_v2 SET duration = 60 WHERE id = 1;`) }));
  assert.deepEqual(r.report.blocking, [
    { code: 'tutor-no-email', oldId: 4 }, { code: 'student-no-grade', oldId: 2 }, { code: 'student-no-email', oldId: 3 },
    { code: 'booking-minutes', oldId: 1 },
  ]);
  assert.equal(r.report.written, false);
  const fixed = run(oldDatabase({ extra: db => db.exec(`UPDATE enrollments SET teacher_id = 4 WHERE id = 1;`) }),
    { fixes: { tutors: { 4: { email: 'nomail@example.com' } } } });
  assert.equal(fixed.report.written, true);
  assert.equal(getStudent(fixed.target, newStudent(fixed, 1)).tutorId, fixed.report.idMap.tutors['4']);
});

test('a student whose teacher is not imported goes to the owner', () => {
  const r = run(oldDatabase({ extra: db => db.exec('UPDATE enrollments SET teacher_id = 3 WHERE id = 2') }));
  assert.equal(r.report.written, true);
  // Noa's latest confirmed booking (3) is Tali's, so Tali keeps her.
  assert.equal(getStudent(r.target, newStudent(r, 2)).tutorId, r.report.idMap.tutors['2']);
  const r2 = run(oldDatabase({ extra: db => db.exec('UPDATE enrollments SET teacher_id = 3 WHERE id = 2; UPDATE bookings_v2 SET teacher_id = 3 WHERE id = 3') }));
  assert.equal(getStudent(r2.target, newStudent(r2, 2)).tutorId, r2.report.idMap.tutors['1']);
  assert.equal(r2.report.notes['tutor-reassigned'], 1);
});

test('a skipped student\'s debt is reported, not lost', () => {
  const r = run(oldDatabase(), { fixes: { students: { 3: { skip: true } } } });
  assert.equal(r.report.written, true);
  assert.equal(r.report.counts.skippedStudents, 1);
  assert.equal(r.report.counts.skippedOwedAgorot, 12000);
  assert.equal(r.report.counts.students, 2);
  assert.equal(r.report.source.owedAgorot, r.report.counts.owedAgorot + r.report.counts.claimedAgorot + r.report.counts.skippedOwedAgorot);
  assert.equal(n(r.target, 'SELECT COUNT(*) FROM student_emails WHERE email = ?', 'family2@example.com'), 0);
});

test('a future lesson with no old payment is charged at the plan price, and a voided one is not charged', () => {
  const r = run(oldDatabase({ extra: db => db.exec(`
    INSERT INTO bookings_v2 (id, student_id, start, "end", duration, status, mode, teacher_id) VALUES
      (7, 2, '2026-12-28T15:00:00.000Z', '2026-12-28T15:45:00.000Z', 45, 'confirmed', 'online', 2),
      (8, 2, '2026-12-29T15:00:00.000Z', '2026-12-29T15:45:00.000Z', 45, 'confirmed', 'online', 2);
    INSERT INTO payments (id, student_id, booking_id, date, kind, amount_agorot, status) VALUES (8, 2, 8, '2026-12-29', 'single', 12000, 'void');`) }));
  assert.equal(r.report.written, true);
  const status = start => r.target.prepare('SELECT c.status, c.amount_agorot FROM charges c JOIN bookings b ON b.id = c.booking_id WHERE b.start = ?').get(start);
  assert.equal(status('2026-12-28T15:00:00.000Z').status, 'owed');
  assert.equal(status('2026-12-29T15:00:00.000Z').status, 'cancelled');
  const planPrice = status('2026-12-28T15:00:00.000Z').amount_agorot;
  assert.equal(r.report.counts.planPriceAgorot, planPrice);
  assert.equal(r.report.counts.owedAgorot + r.report.counts.claimedAgorot, sourceOwed(r.old) + planPrice);
});

test('a dry run writes nothing and reports the same counts', () => {
  const dry = run(oldDatabase(), { dryRun: true });
  assert.equal(dry.report.written, false);
  assert.deepEqual(dry.report.blocking, []);
  for (const t of ['tutors', 'students', 'bookings', 'charges', 'tree_events']) assert.equal(n(dry.target, `SELECT COUNT(*) FROM ${t}`), 0);
  const real = run();
  assert.deepEqual(dry.report.counts, real.report.counts);
  assert.deepEqual(dry.report.notes, real.report.notes);
});

test('an unknown old skill is counted, not fatal', () => {
  const r = run(oldDatabase({ extra: db => db.exec(`
    INSERT INTO plan_nodes (id, plan_id, key, kind, visibility) VALUES (7, 1, 'zz.nope', 'skill', 'active');
    INSERT INTO plan_events (id, plan_id, node_id, type, status, corrects, at) VALUES (10, 1, 7, 'status', 'independent', NULL, '2026-11-12T10:00:00.000Z');`) }));
  assert.equal(r.report.notes['skill-unknown'], 1);
  assert.equal(r.report.written, true);
});

test('a calendar field the new rules refuse is left unset and counted', () => {
  const r = run(oldDatabase({ extra: db => db.exec("UPDATE teachers SET busy_ics = 'http://insecure.example.com/x.ics', teaching_hours = 'nope' WHERE id = 1") }));
  assert.equal(r.report.written, true);
  assert.equal(r.report.notes['calendar-address'], 2);
  const cal = readTutorCalendar(r.target, r.report.idMap.tutors['1']);
  assert.deepEqual(cal.busyIcs, []);
  assert.equal(cal.meetUrl, MEET_URL);
});

test('a fix can make a tutor an owner too', () => {
  const r = run(oldDatabase(), { fixes: { tutors: { 2: { email: 'tutor@example.com', role: 'owner' } } } });
  assert.equal(r.report.written, true);
  const role = id => r.target.prepare('SELECT role FROM tutors WHERE id = ?').get(r.report.idMap.tutors[id]).role;
  assert.equal(role('1'), 'owner');
  assert.equal(role('2'), 'owner');
});

test('an owner with no email is a blocking problem, not a crash', () => {
  // Production's old database: no teacher has an email, and students fall back to the owner.
  const old = oldDatabase({ extra: db => db.exec('UPDATE teachers SET email = NULL WHERE id IN (1, 2)') });
  let report;
  assert.doesNotThrow(() => { report = importOldDatabase(old, openDatabase(':memory:'), master, { fixes: {}, now: NOW, dryRun: true }); });
  assert.ok(report.blocking.some(b => b.code === 'tutor-no-email' && b.oldId === 1), JSON.stringify(report.blocking));
  assert.equal(report.written, false);
});
