// The dashboard's calendar alert, the retry that writes the missing event, and the calendar settings form.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getBooking, markCalendar } from '../../../../frontend/lib/server/booking/store.ts';
import { setTutorCalendar } from '../../../../frontend/lib/server/booking/tutor-calendar.ts';
import {
  calendarAlerts, calendarPageView, parseCalendarForm, retryCalendarEvent,
} from '../../../../frontend/lib/server/booking/calendar-admin.ts';
import { addBooking, DAY, loopDb, now } from '../tutor/loop-fixture.mjs';

function setup({ insert } = {}) {
  const s = loopDb();
  setTutorCalendar(s.db, s.tutorId, { calendarId: 'tutor-cal@example.com' });
  const calls = [];
  const calendar = { insert: insert ?? (async (calendarId, event) => { calls.push({ calendarId, event }); return `ev${calls.length}`; }) };
  const deps = { db: s.db, master: s.master, calendar, now: () => now };
  return { ...s, deps, calls };
}
const failed = (s, startMs) => {
  const id = addBooking(s.db, { studentId: s.studentId, tutorId: s.tutorId, startMs });
  markCalendar(s.db, id, { error: 'Calendar error: 500' }, now);
  return id;
};

test('a failed calendar write shows until it is fixed', async () => {
  const s = setup();
  const id = failed(s, DAY);
  failed(s, -2 * DAY);
  assert.deepEqual(calendarAlerts(s.db, s.tutor, now), [{ bookingId: id, studentName: 'Test Student', start: getBooking(s.db, id).start }]);
  assert.deepEqual(calendarAlerts(s.db, s.owner, now), []);
  assert.equal(await retryCalendarEvent(s.deps, s.owner, id), 'forbidden');
  assert.deepEqual(calendarAlerts(s.db, s.other, now), []);
  assert.equal(await retryCalendarEvent(s.deps, s.other, id), 'forbidden');
  assert.equal(s.calls.length, 0);
  assert.equal(await retryCalendarEvent(s.deps, s.tutor, id), 'ok');
  assert.equal(s.calls.length, 1);
  assert.equal(s.calls[0].calendarId, 'tutor-cal@example.com');
  assert.equal(getBooking(s.db, id).calendarEventId, 'ev1');
  assert.deepEqual(calendarAlerts(s.db, s.tutor, now), []);
  assert.equal(await retryCalendarEvent(s.deps, s.tutor, 9999), 'not-found');
});

test('a retry that fails again keeps the alert', async () => {
  const s = setup({ insert: async () => { throw new Error('Calendar error: 503'); } });
  const id = failed(s, DAY);
  assert.equal(await retryCalendarEvent(s.deps, s.tutor, id), 'failed');
  assert.deepEqual(calendarAlerts(s.db, s.tutor, now).map(a => a.bookingId), [id]);
  const none = setup();
  none.deps.calendar = null;
  const other = failed(none, DAY);
  assert.equal(await retryCalendarEvent(none.deps, none.tutor, other), 'failed');
});

test('a lesson already in the calendar is not written twice', async () => {
  const s = setup();
  const id = addBooking(s.db, { studentId: s.studentId, tutorId: s.tutorId, startMs: DAY });
  markCalendar(s.db, id, { calendarId: 'tutor-cal@example.com', eventId: 'ev-old' }, now);
  assert.equal(await retryCalendarEvent(s.deps, s.tutor, id), 'ok');
  assert.equal(s.calls.length, 0);
});

test('a cancelled lesson is not written to the calendar', async () => {
  const s = setup();
  const id = addBooking(s.db, { studentId: s.studentId, tutorId: s.tutorId, startMs: DAY, status: 'cancelled' });
  markCalendar(s.db, id, { error: 'x' }, now);
  assert.deepEqual(calendarAlerts(s.db, s.tutor, now), []);
  assert.equal(await retryCalendarEvent(s.deps, s.tutor, id), 'not-found');
  assert.equal(s.calls.length, 0);
});

const form = fields => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  return f;
};
const good = {
  calendarId: ' lessons@example.com ',
  busyIcs: 'https://cal.example/a.ics\n\n  https://cal.example/b.ics  \n', meetUrl: 'https://meet.google.com/abc-defg-hij',
};

test('the settings form becomes a patch', () => {
  assert.deepEqual(parseCalendarForm(form(good)), {
    ok: true,
    patch: {
      calendarId: 'lessons@example.com',
      busyIcs: ['https://cal.example/a.ics', 'https://cal.example/b.ics'], meetUrl: 'https://meet.google.com/abc-defg-hij',
    },
  });
  const empty = parseCalendarForm(form({ ...good, busyIcs: '  \n', calendarId: '', meetUrl: '' }));
  assert.equal(empty.ok, true);
  assert.ok(!('busyIcs' in empty.patch));
  assert.equal(empty.patch.calendarId, null);
  assert.equal(empty.patch.meetUrl, null);
  assert.deepEqual(parseCalendarForm(form({ ...good, busyIcs: '', clearBusy: 'on' })).patch.busyIcs, []);
});

test('a bad field is named and nothing is written', () => {
  const s = loopDb();
  const before = s.db.prepare('SELECT * FROM tutors WHERE id = ?').get(s.tutorId);
  const cases = [
    [{ calendarId: 'x'.repeat(600) }, 'calendarId'],
    [{ busyIcs: 'http://cal.example/a.ics' }, 'busyIcs'],
    [{ busyIcs: Array.from({ length: 11 }, (_, i) => `https://cal.example/${i}.ics`).join('\n') }, 'busyIcs'],
    [{ meetUrl: 'meet.google.com/abc' }, 'meetUrl'],
  ];
  for (const [over, field] of cases) {
    const r = parseCalendarForm(form({ ...good, ...over }));
    assert.deepEqual(r, { ok: false, field }, JSON.stringify(over).slice(0, 60));
    assert.ok(!JSON.stringify(r).includes('cal.example'), 'an error never carries an address');
  }
  assert.deepEqual(s.db.prepare('SELECT * FROM tutors WHERE id = ?').get(s.tutorId), before);
});

test('the page never shows a busy address', () => {
  const s = loopDb();
  setTutorCalendar(s.db, s.tutorId, { busyIcs: ['https://cal.example/secret-one.ics', 'https://cal.example/secret-two.ics'], meetUrl: 'https://meet.google.com/abc-defg-hij' });
  const view = calendarPageView(s.db, s.tutor, s.tutorId);
  assert.ok(!JSON.stringify(view).includes('secret'));
  assert.equal(view.busyCount, 2);
  assert.equal(view.tutorName, 'Test Tutor');
  assert.equal(view.meetUrl, 'https://meet.google.com/abc-defg-hij');
  assert.equal(view.calendarId, null);
  assert.deepEqual(view.missing, ['calendar']);
  assert.deepEqual(calendarPageView(s.db, s.other, s.otherId).missing, ['calendar', 'busy']);
});

test('every tutor, the owner too, opens only their own settings', () => {
  const s = loopDb();
  assert.equal(calendarPageView(s.db, s.tutor, s.otherId), 'forbidden');
  assert.equal(calendarPageView(s.db, s.owner, s.tutorId), 'forbidden');
  assert.equal(calendarPageView(s.db, s.owner, s.ownerId).tutorId, s.ownerId);
});
