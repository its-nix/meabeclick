// Submitting a booking: direct bookings, holds for known emails, files, calendar and emails.
// now is Sunday 2026-12-20 08:00 in Israel; the window starts Monday 2026-12-21.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../../../frontend/lib/server/db.ts';
import { setTutorCalendar } from '../../../../frontend/lib/server/booking/tutor-calendar.ts';
import { availableSlots } from '../../../../frontend/lib/server/booking/availability.ts';
import { submitBooking } from '../../../../frontend/lib/server/booking/submit.ts';
import { getStudent } from '../../../../frontend/lib/server/accounts.ts';
import { setUpRoot } from '../../../../frontend/lib/server/drive/folders.ts';
import { fakeDrive } from '../drive-fake.mjs';
import { fixture } from '../tree-fixture.mjs';
import { NOW, OPEN_CALENDAR } from '../helpers.mjs';

const now = new Date('2026-12-20T06:00:00.000Z');
const quiet = OPEN_CALENDAR;
const enc = s => new TextEncoder().encode(s);
const pdf = (name = 'hw.pdf') => new File([enc('%PDF-1.4\n%\u00e2\u00e3\n1 0 obj\n<<>>\nendobj\n%%EOF')], name, { type: 'application/pdf' });
const jpeg = (name = 'photo.jpg') => new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70])], name, { type: 'image/jpeg' });
const count = (db, table) => Number(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n);

async function setup({ drive = true, calendar = 'ok', readCalendar = async () => quiet } = {}) {
  const db = openDatabase(':memory:');
  db.prepare("INSERT INTO tutors (email, name, role, created_at) VALUES ('nikol@example.com', 'Nikol', 'tutor', ?)").run(NOW);
  const tutorId = Number(db.prepare('SELECT id FROM tutors').get().id);
  setTutorCalendar(db, tutorId, { calendarId: 'nikol-cal@example.com', busyIcs: ['https://cal.example/n.ics'], meetUrl: 'https://meet.google.com/abc-defg-hij' });
  const d = fakeDrive();
  if (drive) await setUpRoot(db, d.api, now);
  const sent = [], events = [];
  const cal = calendar === 'ok'
    ? { insert: async (calendarId, event) => { events.push({ calendarId, event }); return `ev${events.length}`; } }
    : calendar === 'throw' ? { insert: async () => { throw new Error('Calendar error: 500'); } } : null;
  const deps = {
    db, readCalendar, now: () => now, master: fixture(), drive: drive ? d.api : null,
    mailer: { send: async m => { sent.push(m); } }, calendar: cal, siteUrl: 'https://site.example',
  };
  const slots = await availableSlots({ db, readCalendar: async () => quiet, now: () => now }, 90, null);
  const fresh = () => availableSlots({ db, readCalendar: async () => quiet, now: () => now }, 90, null);
  return { db, d, deps, sent, events, slots, tutorId, fresh };
}

const req = (slot, over = {}) => ({
  firstName: 'Dana', lastName: 'Cohen', grade: 8, levels: [], topicKey: 'alg.mid', topicOther: null, note: 'שברים',
  minutes: 90, start: slot.start, end: slot.end, mode: 'online', email: 'parent@example.com', phone: '0501234567',
  studentEmail: null, forStudent: null, ...over,
});

test('a new family is booked with a student, a tree, a charge and an event', async () => {
  const { db, deps, sent, events, slots } = await setup();
  const r = await submitBooking(deps, req(slots[0]), [], null, '203.0.113.1');
  assert.equal(r.kind, 'booked', JSON.stringify(r));
  const s = getStudent(db, r.studentId);
  assert.deepEqual(s.emails, [{ email: 'parent@example.com', isPayer: true }]);
  assert.equal(count(db, 'student_trees'), 1);
  assert.equal(db.prepare('SELECT amount_agorot FROM charges WHERE booking_id = ?').get(r.bookingId).amount_agorot, 21500);
  assert.equal(db.prepare('SELECT phone FROM students WHERE id = ?').get(r.studentId).phone, '0501234567');
  assert.equal(events.length, 1);
  assert.equal(events[0].calendarId, 'nikol-cal@example.com');
  assert.equal(events[0].event.colorId, '6');
  assert.equal(db.prepare('SELECT calendar_event_id FROM bookings').get().calendar_event_id, 'ev1');
  assert.deepEqual(sent.map(m => m.to).sort(), ['nikol@example.com', 'parent@example.com']);
  const family = sent.find(m => m.to === 'parent@example.com');
  assert.match(family.text, /https:\/\/site\.example\/signin\/link\?t=[A-Za-z0-9_-]{43}/);
  assert.ok(!sent.find(m => m.to === 'nikol@example.com').subject.includes('להוסיף ליומן'));
});

test('two submits for one slot book it once', async () => {
  const { db, deps, slots } = await setup();
  const [a, b] = await Promise.all([
    submitBooking(deps, req(slots[0]), [], null, '203.0.113.1'),
    submitBooking(deps, req(slots[0], { email: 'other@example.com', firstName: 'Noa' }), [], null, '203.0.113.2'),
  ]);
  assert.deepEqual([a.kind, b.kind].sort(), ['booked', 'taken']);
  assert.equal(count(db, 'bookings'), 1);
  assert.equal(count(db, 'charges'), 1);
});

test('a time the tutor does not offer is refused', async () => {
  const at = (iso, minutes = 90) => ({ start: iso, end: new Date(Date.parse(iso) + minutes * 60_000).toISOString() });
  const { db, deps, slots } = await setup();
  const cases = {
    past: at('2026-12-19T10:00:00.000Z'),
    eightDays: at('2026-12-28T10:00:00.000Z'),
    lateNight: at('2026-12-21T21:00:00.000Z'), // 23:00 in Israel
    offGrid: at(new Date(Date.parse(slots[0].start) + 10 * 60_000).toISOString()),
  };
  for (const [name, slot] of Object.entries(cases)) {
    const r = await submitBooking(deps, req(slot), [], null, '203.0.113.1');
    assert.deepEqual(r, { kind: 'refused', code: 'not-offered' }, name);
  }
  const busy = await setup({ readCalendar: async () => ({ ...quiet, busy: [{ start: slots[0].start, end: slots[0].end }] }) });
  assert.deepEqual(await submitBooking(busy.deps, req(slots[0]), [], null, '203.0.113.1'), { kind: 'refused', code: 'not-offered' });
  assert.equal(count(db, 'bookings') + count(busy.db, 'bookings'), 0);
  assert.equal(count(db, 'students'), 0);
});

test('a known email signed out is held, not booked', async () => {
  const { db, deps, sent, slots, fresh } = await setup();
  const first = await submitBooking(deps, req(slots[0]), [], null, '203.0.113.1');
  assert.equal(first.kind, 'booked');
  sent.length = 0;
  const later = (await fresh())[3];
  const r = await submitBooking(deps, req(later, { firstName: 'Noa' }), [], null, '203.0.113.1');
  assert.deepEqual(r, { kind: 'held', notSaved: [] });
  assert.equal(count(db, 'bookings'), 1);
  assert.equal(count(db, 'students'), 1, 'no student is made or merged on a name');
  assert.equal(count(db, 'booking_holds'), 1);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'parent@example.com');
  assert.match(sent[0].text, /https:\/\/site\.example\/book\/confirm\?t=[A-Za-z0-9_-]{43}/);
});

test('a signed-in family books for its own student directly', async () => {
  const { db, deps, slots, fresh } = await setup();
  const first = await submitBooking(deps, req(slots[0]), [], null, '203.0.113.1');
  const [, , , later, , , , other] = await fresh();
  const session = { kind: 'family', email: 'parent@example.com', studentId: first.studentId, isPayer: true };
  const r = await submitBooking(deps, req(later, { forStudent: first.studentId, grade: 9 }), [], session, '203.0.113.1');
  assert.equal(r.kind, 'booked', JSON.stringify(r));
  assert.equal(r.studentId, first.studentId);
  assert.equal(count(db, 'students'), 1);
  assert.equal(getStudent(db, first.studentId).grade, 9, 'the family states the current grade');
  const stranger = await submitBooking(deps, req(other, { forStudent: 999 }), [], session, '203.0.113.1');
  assert.deepEqual(stranger, { kind: 'refused', code: 'not-offered' });
});

test('a failed calendar write keeps the booking and flags it', async () => {
  const { db, deps, sent, slots } = await setup({ calendar: 'throw' });
  const r = await submitBooking(deps, req(slots[0]), [], null, '203.0.113.1');
  assert.equal(r.kind, 'booked');
  const row = db.prepare('SELECT calendar_failed_at, calendar_event_id FROM bookings').get();
  assert.ok(row.calendar_failed_at);
  assert.equal(row.calendar_event_id, null);
  assert.ok(sent.find(m => m.to === 'nikol@example.com').subject.endsWith('(להוסיף ליומן!)'));
});

test('without Drive the booking goes through and says the files did not arrive', async () => {
  const { deps, sent, slots } = await setup({ drive: false });
  const r = await submitBooking(deps, req(slots[0]), [pdf(), jpeg()], null, '203.0.113.1');
  assert.equal(r.kind, 'booked');
  assert.equal(r.filesMissing, 2);
  assert.deepEqual(r.notSaved, ['hw.pdf', 'photo.jpg']);
  assert.match(sent.find(m => m.to === 'parent@example.com').text, /2 מהקבצים/);
});

test('a disguised or oversized file is skipped and named, and the lesson is booked', async () => {
  const { db, d, deps, slots } = await setup();
  const fake = new File([enc('<html>not a pdf</html>')], 'hw.pdf', { type: 'application/pdf' });
  const big = new File([new Uint8Array(25 * 1024 * 1024 + 1)], 'big.pdf');
  const r = await submitBooking(deps, req(slots[0]), [pdf('good.pdf'), fake, big], null, '203.0.113.1');
  assert.equal(r.kind, 'booked', JSON.stringify(r));
  assert.deepEqual(r.notSaved, ['hw.pdf', 'big.pdf']);
  assert.deepEqual(d.calls.filter(c => c.op === 'upload').map(c => c.name), ['good.pdf']);
  assert.equal(count(db, 'drive_files'), 1);
});

test('a hold whose email could not be sent is cancelled', async () => {
  const { db, deps, slots, fresh } = await setup();
  await submitBooking(deps, req(slots[0]), [], null, '203.0.113.1');
  const later = (await fresh())[3];
  const broken = { ...deps, mailer: { send: async () => { throw new Error('smtp down'); } } };
  const r = await submitBooking(broken, req(later, { firstName: 'Noa' }), [jpeg()], null, '203.0.113.1');
  assert.deepEqual(r, { kind: 'refused', code: 'mail' });
  assert.equal(db.prepare('SELECT status FROM booking_holds').get().status, 'expired');
  assert.ok((await fresh()).some(s => s.start === later.start), 'the time is free again');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM drive_files WHERE trashed_at IS NULL').get().n, 0);
});

test('the answer does not wait for the after-booking steps', async () => {
  const { deps, slots } = await setup();
  const jobs = [];
  let release, reached;
  const atCalendar = new Promise(res => { reached = res; });
  // The calendar call hangs until released: submit must answer while it hangs.
  const slow = { insert: () => new Promise(r => { release = () => r('ev-late'); reached(); }) };
  const r = await submitBooking({ ...deps, calendar: slow, defer: job => { jobs.push(job()); } }, req(slots[0]), [], null, '203.0.113.1');
  assert.equal(r.kind, 'booked');
  assert.equal(jobs.length, 1);
  await atCalendar; // wait for the after-booking steps to reach the calendar, however long Drive takes
  release();
  await Promise.all(jobs);
});

test('booked files end in the lesson folder', async () => {
  const { db, deps, sent, slots } = await setup();
  const r = await submitBooking(deps, req(slots[0]), [jpeg('תמונה.jpg')], null, '203.0.113.1');
  assert.equal(r.kind, 'booked');
  assert.equal(r.filesMissing, 0);
  const row = db.prepare('SELECT folder_key, student_id, kind, name, mime_type FROM drive_files').get();
  assert.deepEqual({ ...row }, {
    folder_key: `students/s${r.studentId}/lessons/b${r.bookingId}/family-files`, student_id: r.studentId,
    kind: 'family-file', name: 'תמונה.jpg', mime_type: 'image/jpeg',
  });
  assert.match(sent.find(m => m.to === 'nikol@example.com').text, /קבצים:\nתמונה\.jpg/);
});

test('a refused time stores no file', async () => {
  const { d, deps } = await setup();
  const r = await submitBooking(deps, req({ start: '2026-12-21T21:00:00.000Z', end: '2026-12-21T22:30:00.000Z' }), [pdf()], null, '203.0.113.1');
  assert.deepEqual(r, { kind: 'refused', code: 'not-offered' });
  assert.equal(d.calls.filter(c => c.op === 'upload').length, 0);
});

test('too many submits from one email are refused', async () => {
  const { deps } = await setup();
  const late = { start: '2026-12-21T21:00:00.000Z', end: '2026-12-21T22:30:00.000Z' };
  for (let i = 0; i < 10; i++) await submitBooking(deps, req(late), [], null, '203.0.113.1');
  assert.deepEqual(await submitBooking(deps, req(late), [], null, '203.0.113.1'), { kind: 'refused', code: 'too-many' });
});

test('the booking goes to the tutor the family picked, and only to one they may book with', async () => {
  const { db, deps, slots, tutorId } = await setup();
  db.prepare("INSERT INTO tutors (email, name, role, created_at) VALUES ('lior@example.com', 'Lior', 'tutor', ?)").run(NOW);
  const lior = Number(db.prepare("SELECT id FROM tutors WHERE name = 'Lior'").get().id);
  setTutorCalendar(db, lior, { calendarId: 'lior-cal@example.com', busyIcs: ['https://cal.example/l.ics'] });
  const r = await submitBooking(deps, req(slots[0], { tutorId: lior }), [], null, '203.0.113.1');
  assert.equal(r.kind, 'booked', JSON.stringify(r));
  assert.equal(Number(db.prepare('SELECT tutor_id FROM bookings').get().tutor_id), lior);
  assert.equal(getStudent(db, r.studentId).tutorId, lior);
  const other = await submitBooking(deps, req(slots[5], { tutorId }), [], null, '203.0.113.1');
  assert.deepEqual(other, { kind: 'refused', code: 'other-tutor' });
});

test('a booking tells the lesson agent once, when the agent is on', async () => {
  const { db, deps, slots } = await setup();
  await submitBooking(deps, req(slots[0]), [], null, '203.0.113.1');
  assert.equal(count(db, 'agent_events'), 0);
  const on = await setup();
  process.env.LESSON_AGENT_KEY = 'k';
  try {
    const r = await submitBooking(on.deps, req(on.slots[0]), [], null, '203.0.113.1');
    assert.deepEqual(on.db.prepare('SELECT key, state FROM agent_events').all().map(e => ({ ...e })), [{ key: `booked:b${r.bookingId}`, state: 'waiting' }]);
  } finally { delete process.env.LESSON_AGENT_KEY; }
});
