// tests/unit/backend/booking/tutor-calendar.test.mjs
//
// A tutor's calendar settings (migration 6) and the script that sets them.
// Busy-calendar addresses are secrets: the script prints only a count.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../../../../frontend/lib/server/db.ts';
import { readTutorCalendar, setTutorCalendar, bookableTutors } from '../../../../frontend/lib/server/booking/tutor-calendar.ts';
import { DEFAULT_HOURS } from '../../../../frontend/lib/shared/teaching-hours.ts';
import { NOW, seedStudent } from '../helpers.mjs';

function tutor(db, email = 'tutor@example.com') {
  db.prepare("INSERT INTO tutors (email, name, role, created_at) VALUES (?, 'Test Tutor', 'tutor', ?)").run(email, NOW);
  return Number(db.prepare('SELECT id FROM tutors WHERE email = ?').get(email).id);
}

test('a tutor without settings uses the default hours and is not bookable', () => {
  const db = openDatabase(':memory:');
  const id = tutor(db);
  assert.deepEqual(readTutorCalendar(db, id), {
    availabilitySource: 'hours', teachingHours: DEFAULT_HOURS, calendarId: null, busyIcs: [], meetUrl: null,
  });
  assert.equal(readTutorCalendar(db, id + 1), null);
  assert.deepEqual(bookableTutors(db), []);
});

test('a tutor with a calendar and a busy address is bookable', () => {
  const db = openDatabase(':memory:');
  const a = tutor(db, 'a@example.com');
  const b = tutor(db, 'b@example.com');
  const c = tutor(db, 'c@example.com');
  setTutorCalendar(db, a, { calendarId: 'cal-a@example.com', busyIcs: ['https://cal.example/a.ics'] });
  setTutorCalendar(db, b, { calendarId: 'cal-b@example.com' }); // no busy address
  setTutorCalendar(db, c, { calendarId: 'cal-c@example.com', busyIcs: ['https://cal.example/c.ics'] });
  db.prepare('UPDATE tutors SET active = 0 WHERE id = ?').run(c);
  const list = bookableTutors(db);
  assert.deepEqual(list.map(t => t.id), [a]);
  assert.equal(list[0].email, 'a@example.com');
  assert.equal(list[0].name, 'Test Tutor');
  assert.deepEqual(list[0].settings.busyIcs, ['https://cal.example/a.ics']);
  assert.equal(list[0].settings.calendarId, 'cal-a@example.com');
});

test('settings round-trip, and a patch leaves other fields as they were', () => {
  const db = openDatabase(':memory:');
  const id = tutor(db);
  const hours = { 0: ['09:00', '13:00'] };
  setTutorCalendar(db, id, { availabilitySource: 'calendar', teachingHours: hours, meetUrl: 'https://meet.example/abc' });
  setTutorCalendar(db, id, { calendarId: 'cal@example.com' });
  assert.deepEqual(readTutorCalendar(db, id), {
    availabilitySource: 'calendar', teachingHours: hours, calendarId: 'cal@example.com', busyIcs: [], meetUrl: 'https://meet.example/abc',
  });
  setTutorCalendar(db, id, { teachingHours: null, meetUrl: null });
  assert.deepEqual(readTutorCalendar(db, id).teachingHours, DEFAULT_HOURS);
  assert.equal(readTutorCalendar(db, id).meetUrl, null);
});

test('busy addresses must be https', () => {
  const db = openDatabase(':memory:');
  const id = tutor(db);
  assert.throws(() => setTutorCalendar(db, id, { busyIcs: ['http://x.example/a.ics'] }), /bad busyIcs/);
  assert.throws(() => setTutorCalendar(db, id, { busyIcs: Array(11).fill('https://x.example/a.ics') }), /bad busyIcs/);
  assert.throws(() => setTutorCalendar(db, id, { busyIcs: [`https://x.example/${'a'.repeat(2048)}`] }), /bad busyIcs/);
  assert.deepEqual(readTutorCalendar(db, id).busyIcs, []);
});

test('a Meet room must be https', () => {
  const db = openDatabase(':memory:');
  const id = tutor(db);
  assert.throws(() => setTutorCalendar(db, id, { meetUrl: 'http://meet.example/abc' }), /bad meetUrl/);
  assert.throws(() => setTutorCalendar(db, id, { availabilitySource: 'both' }), /bad availabilitySource/);
  assert.throws(() => setTutorCalendar(db, id, { teachingHours: { 6: ['09:00', '10:00'] } }), /bad teachingHours/);
});

test('the script never prints a busy address', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mb-tutor-cal-'));
  try {
    const path = join(dir, 'test.db');
    const db = openDatabase(path);
    const id = tutor(db, 'nikol@example.com');
    db.close();
    const r = spawnSync(process.execPath, [
      '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', 'scripts/backend/tutor-calendar.mjs', 'nikol@example.com',
      '--calendar-id', 'cal@example.com', '--busy-ics', 'https://cal.example/secret.ics',
    ], { env: { ...process.env, MEABECLICK_DB_PATH: path }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stdout + r.stderr, /secret/);
    assert.equal(r.stdout.trim(), `tutor ${id}: source=hours calendar=set busy addresses=1 meet=none bookable=yes`);
    const bad = spawnSync(process.execPath, [
      '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', 'scripts/backend/tutor-calendar.mjs', 'nikol@example.com',
      '--busy-ics', 'http://cal.example/secret.ics',
    ], { env: { ...process.env, MEABECLICK_DB_PATH: path }, encoding: 'utf8' });
    assert.equal(bad.status, 1);
    assert.doesNotMatch(bad.stdout + bad.stderr, /secret/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('holds and bookings refuse an end before the start', () => {
  const db = openDatabase(':memory:');
  const studentId = seedStudent(db, { grade: 9 });
  const tutorId = db.prepare('SELECT tutor_id FROM students WHERE id = ?').get(studentId).tutor_id;
  const start = '2026-12-20T10:00:00.000Z';
  const booking = end => db.prepare(`INSERT INTO bookings (student_id, tutor_id, start, "end", minutes, mode, phone, contact_email, created_at)
    VALUES (?, ?, ?, ?, 45, 'online', '0500000000', 'family@example.com', ?)`).run(studentId, tutorId, start, end, NOW);
  const hold = (end, hash) => db.prepare(`INSERT INTO booking_holds (token_hash, email, tutor_id, start, "end", request, created_at, expires_at)
    VALUES (?, 'family@example.com', ?, ?, ?, '{}', ?, ?)`).run(hash, tutorId, start, end, NOW, start);
  assert.throws(() => booking(start), /CHECK/);
  assert.throws(() => booking('2026-12-20T09:00:00.000Z'), /CHECK/);
  assert.throws(() => hold(start, 'h1'), /CHECK/);
  booking('2026-12-20T10:45:00.000Z');
  hold('2026-12-20T10:45:00.000Z', 'h2');
});
