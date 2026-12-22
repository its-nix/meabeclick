// tests/unit/backend/booking/availability.test.mjs
//
// Which times a family is offered, and which tutor takes one. Calendars are
// faked; now is Sunday 2026-12-20 08:00 in Israel (UTC+2), so the booking
// window starts Monday 2026-12-21. Tutors use hours mode, default hours.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../../../frontend/lib/server/db.ts';
import { setTutorCalendar } from '../../../../frontend/lib/server/booking/tutor-calendar.ts';
import { insertBooking, createHold } from '../../../../frontend/lib/server/booking/store.ts';
import { candidateTutors, availableSlots, tutorFor, tutorTimes } from '../../../../frontend/lib/server/booking/availability.ts';
import { NOW, OPEN_CALENDAR } from '../helpers.mjs';

const now = new Date('2026-12-20T06:00:00.000Z');
/** An Israel wall-clock time on Monday 2026-12-21 (UTC+2), as a UTC ISO string. */
const mon = (hh, mm = 0) => new Date(Date.UTC(2026, 11, 21, hh - 2, mm)).toISOString();
const iv = (a, b) => ({ start: a, end: b });
const quiet = OPEN_CALENDAR;

function tutor(db, email, over = {}) {
  db.prepare("INSERT INTO tutors (email, name, role, created_at) VALUES (?, ?, 'tutor', ?)").run(email, email.split('@')[0], NOW);
  const id = Number(db.prepare('SELECT id FROM tutors WHERE email = ?').get(email).id);
  setTutorCalendar(db, id, { calendarId: `cal-${id}@example.com`, busyIcs: [`https://cal.example/${id}.ics`], ...over });
  return id;
}

function student(db, tutorId, email) {
  const r = db.prepare("INSERT INTO students (first_name, last_name, grade, levels, tutor_id, created_at) VALUES ('Dana', 'Cohen', 8, '[]', ?, ?)").run(tutorId, NOW);
  const id = Number(r.lastInsertRowid);
  db.prepare('INSERT INTO student_emails (student_id, email, is_payer, added_at) VALUES (?, ?, 1, ?)').run(id, email, NOW);
  return id;
}

/** A fake reader: per-tutor answers, and a log of who was read over what. */
function calendars(byTutor) {
  const calls = [];
  const readCalendar = async (t, timeMin, timeMax) => {
    calls.push({ id: t.id, timeMin, timeMax });
    return byTutor[t.id] ?? quiet;
  };
  return { readCalendar, calls };
}

const deps = (db, readCalendar) => ({ db, readCalendar, now: () => now });
const startsOn = (slots, day) => slots.filter(s => s.start.startsWith(day)).map(s => s.start);

test('a family with a student sees only their tutor\'s times', async () => {
  const db = openDatabase(':memory:');
  const a = tutor(db, 'a@example.com');
  const b = tutor(db, 'b@example.com');
  const s = student(db, a, 'family@example.com');
  assert.deepEqual(candidateTutors(db, { studentId: s }), [a]);
  assert.deepEqual(candidateTutors(db, { email: 'family@example.com' }), [a]);
  const { readCalendar, calls } = calendars({ [a]: { ...quiet, busy: [iv(mon(8), mon(12))] } });
  const slots = await availableSlots(deps(db, readCalendar), 90, { studentId: s });
  const monday = startsOn(slots, '2026-12-21');
  assert.ok(monday.length > 0);
  assert.equal(monday[0], mon(12, 30), 'busy until 12:00, then the 30-minute buffer');
  assert.ok(monday.every(x => x >= mon(12, 30)));
  assert.deepEqual([...new Set(calls.map(c => c.id))], [a], 'only their tutor is read');
});

test('a new family sees every bookable tutor\'s times', async () => {
  const db = openDatabase(':memory:');
  const a = tutor(db, 'a@example.com');
  const b = tutor(db, 'b@example.com');
  tutor(db, 'c@example.com', { calendarId: null }); // not bookable
  assert.deepEqual(candidateTutors(db, null), [a, b]);
  assert.deepEqual(candidateTutors(db, { email: 'nobody@example.com' }), [a, b]);
  const { readCalendar } = calendars({ [a]: { ...quiet, busy: [iv(mon(7), mon(22))] } });
  const slots = await availableSlots(deps(db, readCalendar), 45, null);
  assert.ok(startsOn(slots, '2026-12-21').includes(mon(8)), 'only b is free at Monday 08:00');
  const starts = slots.map(s => s.start);
  assert.equal(new Set(starts).size, starts.length, 'one slot per start time');
});

test('a student whose tutor is no longer bookable falls back to every bookable tutor', () => {
  const db = openDatabase(':memory:');
  const a = tutor(db, 'a@example.com');
  const b = tutor(db, 'b@example.com');
  const s = student(db, a, 'family@example.com');
  db.prepare('UPDATE tutors SET active = 0 WHERE id = ?').run(a);
  assert.deepEqual(candidateTutors(db, { studentId: s }), [b]);
  assert.deepEqual(candidateTutors(db, { email: 'family@example.com' }), [b]);
});

test('a booked lesson and a live hold remove their time', async () => {
  const db = openDatabase(':memory:');
  const a = tutor(db, 'a@example.com');
  const s = student(db, a, 'family@example.com');
  insertBooking(db, { studentId: s, tutorId: a, start: mon(10), end: mon(11, 30), minutes: 90, mode: 'online',
    topicKey: null, topicOther: null, note: '', phone: '0500000000', contactEmail: 'family@example.com' }, now);
  const hold = createHold(db, { email: 'other@example.com', tutorId: a, start: mon(15), end: mon(15, 45), request: {}, fileIds: [] }, now);
  assert.equal(typeof hold, 'object');
  const { readCalendar } = calendars({});
  const monday = startsOn(await availableSlots(deps(db, readCalendar), 45, null), '2026-12-21');
  assert.ok(monday.includes(mon(9)), 'free before the lesson');
  for (const taken of [mon(9, 30), mon(10), mon(11), mon(11, 30), mon(14, 30), mon(15), mon(15, 30)]) {
    assert.ok(!monday.includes(taken), `${taken} is taken`);
  }
  assert.ok(monday.includes(mon(11, 45)), 'free after the lesson and its 15-minute break');
  assert.ok(monday.includes(mon(16)), 'free after the hold and its break');
});

test('a tutor whose calendar could not be read in calendar mode offers nothing', async () => {
  const db = openDatabase(':memory:');
  const a = tutor(db, 'a@example.com', { availabilitySource: 'calendar' });
  const { readCalendar } = calendars({ [a]: { ...quiet, windows: [iv(mon(8), mon(20))], failed: 1 } });
  assert.deepEqual(await availableSlots(deps(db, readCalendar), 45, null), []);
  const ok = calendars({ [a]: { ...quiet, windows: [iv(mon(8), mon(20))] } });
  assert.ok((await availableSlots(deps(db, ok.readCalendar), 45, null)).length > 0, 'the same windows, read, are offered');
});

test('the tutor for a slot is the one who offers it', async () => {
  const db = openDatabase(':memory:');
  const a = tutor(db, 'a@example.com');
  const b = tutor(db, 'b@example.com');
  const { readCalendar } = calendars({ [a]: { ...quiet, busy: [iv(mon(8), mon(12))] } });
  const d = deps(db, readCalendar);
  assert.equal(await tutorFor(d, [a, b], mon(9), mon(10, 30)), b);
  assert.equal(await tutorFor(d, [a, b], mon(14), mon(15, 30)), a, 'both free: the first candidate');
  assert.equal(await tutorFor(d, [a], mon(9), mon(10, 30)), null, 'busy in the calendar');
  assert.equal(await tutorFor(d, [a, b], mon(23), mon(23, 45)), null, 'outside the hours');
  assert.equal(await tutorFor(d, [a, b], mon(14, 10), mon(14, 55)), null, 'off the 30-minute grid');
  const past = new Date(now.getTime() - 3600_000);
  assert.equal(await tutorFor(d, [a, b], past.toISOString(), new Date(past.getTime() + 45 * 60_000).toISOString()), null, 'in the past');
  const later = new Date(Date.UTC(2026, 11, 28, 8)); // Monday a week on: outside the 7 days
  assert.equal(await tutorFor(d, [a, b], later.toISOString(), new Date(later.getTime() + 45 * 60_000).toISOString()), null, 'outside the 7 days');
  assert.equal(await tutorFor(d, [a, b], mon(14), mon(14, 50)), null, 'not a plan length');
  assert.equal(await tutorFor(d, [a, b], 'not a date', mon(15)), null, 'a forged time');
  assert.equal(await tutorFor(d, [], mon(14), mon(14, 45)), null, 'no candidates');
});

test('the family picks a tutor and sees only their times', async () => {
  const db = openDatabase(':memory:');
  const a = tutor(db, 'a@example.com');
  const b = tutor(db, 'b@example.com');
  const { readCalendar } = calendars({ [a]: quiet, [b]: { ...quiet, windows: [iv(mon(16), mon(18))] } });
  const r = await tutorTimes(deps(db, readCalendar), 90, null, b);
  assert.deepEqual(r.tutors, [{ id: a, name: 'a' }, { id: b, name: 'b' }]);
  assert.equal(r.tutor, b);
  assert.deepEqual(r.slots.map(s => s.start), [mon(16), mon(16, 30)]);
});

test('with no pick, the first tutor who has a free time is shown', async () => {
  const db = openDatabase(':memory:');
  const a = tutor(db, 'a@example.com');
  const b = tutor(db, 'b@example.com');
  const { readCalendar } = calendars({ [a]: { ...quiet, windows: [] }, [b]: quiet });
  assert.equal((await tutorTimes(deps(db, readCalendar), 90, null, null)).tutor, b);
  const s = student(db, a, 'family@example.com');
  const own = await tutorTimes(deps(db, readCalendar), 90, { studentId: s }, b);
  assert.deepEqual([own.tutor, own.tutors.length, own.slots.length], [a, 1, 0], 'a returning family keeps their tutor');
});
