// Confirming a held booking from the email it was sent to.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../../../frontend/lib/server/db.ts';
import { setTutorCalendar } from '../../../../frontend/lib/server/booking/tutor-calendar.ts';
import { availableSlots } from '../../../../frontend/lib/server/booking/availability.ts';
import { submitBooking } from '../../../../frontend/lib/server/booking/submit.ts';
import { confirmHold, viewHold } from '../../../../frontend/lib/server/booking/confirm.ts';
import { getStudent } from '../../../../frontend/lib/server/accounts.ts';
import { readSession } from '../../../../frontend/lib/server/auth/sessions.ts';
import { setUpRoot } from '../../../../frontend/lib/server/drive/folders.ts';
import { fakeDrive } from '../drive-fake.mjs';
import { fixture } from '../tree-fixture.mjs';
import { NOW, OPEN_CALENDAR } from '../helpers.mjs';

const now = new Date('2026-12-20T06:00:00.000Z');
const quiet = OPEN_CALENDAR;
const count = (db, table) => Number(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n);
const jpeg = () => new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70])], 'page.jpg');

/** A family with one booked student, and a second request from the same email, signed out: held. */
async function held() {
  const db = openDatabase(':memory:');
  db.prepare("INSERT INTO tutors (email, name, role, created_at) VALUES ('nikol@example.com', 'Nikol', 'tutor', ?)").run(NOW);
  setTutorCalendar(db, 1, { calendarId: 'nikol-cal@example.com', busyIcs: ['https://cal.example/n.ics'] });
  const d = fakeDrive();
  await setUpRoot(db, d.api, now);
  const sent = [];
  const deps = {
    db, readCalendar: async () => quiet, now: () => now, master: fixture(), drive: d.api,
    mailer: { send: async m => { sent.push(m); } }, calendar: { insert: async () => 'ev' }, siteUrl: 'https://site.example',
  };
  const slots = () => availableSlots({ db, readCalendar: async () => quiet, now: () => now }, 90, null);
  const base = slot => ({
    firstName: 'Dana', lastName: 'Cohen', grade: 8, levels: [], topicKey: 'alg.mid', topicOther: null, note: '',
    minutes: 90, start: slot.start, end: slot.end, mode: 'online', email: 'parent@example.com', phone: '0501234567',
    studentEmail: null, forStudent: null,
  });
  const first = await submitBooking(deps, base((await slots())[0]), [], null, '203.0.113.1');
  const slot = (await slots())[3];
  sent.length = 0;
  const r = await submitBooking(deps, { ...base(slot), firstName: 'Noa', grade: 6 }, [jpeg()], null, '203.0.113.1');
  assert.equal(r.kind, 'held');
  const token = sent[0].text.match(/\/book\/confirm\?t=([A-Za-z0-9_-]{43})/)[1];
  sent.length = 0;
  return { db, d, deps, sent, token, slot, existingId: first.studentId };
}

test('opening the confirmation does not confirm', async () => {
  const { db, deps, token, existingId } = await held();
  for (let i = 0; i < 2; i++) {
    const v = viewHold(db, deps.master, token, now);
    assert.deepEqual(v.students, [{ id: existingId, name: 'Dana Cohen' }]);
    assert.equal(v.minutes, 90);
    assert.equal(v.topic, 'alg.mid');
    assert.match(v.when, /^יום \S+, \d{1,2} ב\S+ בשעה \d\d:\d\d$/);
  }
  assert.equal(count(db, 'bookings'), 1);
  assert.equal(viewHold(db, deps.master, 'x'.repeat(43), now), null);
});

test('confirming books once for the chosen student', async () => {
  const { db, deps, token, existingId, sent } = await held();
  const r = await confirmHold(deps, token, existingId, now);
  assert.equal(r.kind, 'booked', JSON.stringify(r));
  assert.equal(r.studentId, existingId);
  assert.equal(count(db, 'bookings'), 2);
  assert.equal(count(db, 'students'), 1);
  assert.equal(getStudent(db, existingId).grade, 8, 'a held request never changes a chosen sibling\'s grade');
  const file = db.prepare('SELECT folder_key, student_id FROM drive_files').get();
  assert.equal(file.folder_key, `students/s${existingId}/lessons/b${r.bookingId}/family-files`);
  assert.equal(file.student_id, existingId);
  const s = readSession(db, r.sessionToken, now);
  assert.deepEqual({ kind: s.kind, email: s.email, studentId: s.studentId }, { kind: 'family', email: 'parent@example.com', studentId: existingId });
  assert.equal(db.prepare('SELECT persistent FROM sessions').get().persistent, 0);
  assert.ok(sent.some(m => m.to === 'parent@example.com'));
  assert.deepEqual(await confirmHold(deps, token, existingId, now), { kind: 'expired' });
  assert.equal(count(db, 'bookings'), 2);
});

test('confirming as a new student creates one', async () => {
  const { db, deps, token } = await held();
  const r = await confirmHold(deps, token, 'new', now);
  assert.equal(r.kind, 'booked');
  const s = getStudent(db, r.studentId);
  assert.equal(s.firstName, 'Noa');
  assert.equal(s.grade, 6);
  assert.deepEqual(s.emails, [{ email: 'parent@example.com', isPayer: true }]);
  assert.equal(count(db, 'students'), 2);
});

test('a student the email is not on is refused', async () => {
  const { db, deps, token } = await held();
  db.prepare("INSERT INTO students (first_name, last_name, grade, levels, tutor_id, created_at) VALUES ('Other', 'Kid', 8, '[]', 1, ?)").run(NOW);
  const stranger = Number(db.prepare("SELECT id FROM students WHERE first_name = 'Other'").get().id);
  assert.deepEqual(await confirmHold(deps, token, stranger, now), { kind: 'bad-student' });
  assert.equal(count(db, 'bookings'), 1);
});

test('an expired hold cannot be confirmed', async () => {
  const { db, deps, token } = await held();
  const expiresAt = db.prepare('SELECT expires_at FROM booking_holds').get().expires_at;
  const late = new Date(Date.parse(expiresAt) + 1);
  assert.deepEqual(await confirmHold({ ...deps, now: () => late }, token, 'new', late), { kind: 'expired' });
  assert.equal(viewHold(db, deps.master, token, late), null);
});

test('a sibling who learns with another tutor cannot take this tutor\'s held time', async () => {
  const { db, deps, token, existingId } = await held();
  db.prepare("INSERT INTO tutors (email, name, role, created_at) VALUES ('lior@example.com', 'Lior', 'tutor', ?)").run(NOW);
  const lior = Number(db.prepare("SELECT id FROM tutors WHERE name = 'Lior'").get().id);
  setTutorCalendar(db, lior, { calendarId: 'lior-cal@example.com', busyIcs: ['https://cal.example/l.ics'] });
  db.prepare('UPDATE students SET tutor_id = ? WHERE id = ?').run(lior, existingId);
  assert.deepEqual(viewHold(db, deps.master, token, now).students, []);
  assert.deepEqual(await confirmHold(deps, token, existingId, now), { kind: 'bad-student' });
  assert.equal(count(db, 'bookings'), 1);
});

test('a held time the tutor no longer marks as available is not booked', async () => {
  const { db, deps, token, existingId } = await held();
  const closed = { ...deps, readCalendar: async () => ({ ...quiet, windows: [] }) };
  assert.deepEqual(await confirmHold(closed, token, existingId, now), { kind: 'taken' });
  assert.equal(count(db, 'bookings'), 1);
  assert.equal(count(db, 'charges'), 1);
});

test('a live hold for the next morning still confirms after midnight', async () => {
  const { db, deps, token, existingId } = await held();
  const slotStart = db.prepare('SELECT start FROM booking_holds').get().start;
  // Just after UTC midnight of the lesson's own day, the hold still alive; the reader returns only what was asked for.
  const later = new Date(`${slotStart.slice(0, 10)}T00:10:00.000Z`);
  db.prepare('UPDATE booking_holds SET expires_at = ?').run(new Date(later.getTime() + 3600_000).toISOString());
  const readCalendar = async (t, timeMin, timeMax) => ({ ...quiet, windows: quiet.windows.filter(w => w.start < timeMax && w.end > timeMin) });
  assert.equal((await confirmHold({ ...deps, readCalendar, now: () => later }, token, existingId, later)).kind, 'booked');
});

test('a hold that expires while the calendar is read is not booked', async () => {
  const { db, deps, token, existingId } = await held();
  const expiresAt = Date.parse(db.prepare('SELECT expires_at FROM booking_holds').get().expires_at);
  let clock = new Date(expiresAt - 1000);
  const readCalendar = async () => { clock = new Date(expiresAt + 1000); return quiet; };
  assert.deepEqual(await confirmHold({ ...deps, readCalendar, now: () => clock }, token, existingId, clock), { kind: 'expired' });
  assert.equal(count(db, 'bookings'), 1);
});
