// tests/unit/backend/booking/event.test.mjs
//
// The calendar event a booking writes. Ported from the bookingEvent tests in
// tests/unit/lesson-mode.test.mjs, which also cover the old database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bookingEvent } from '../../../../frontend/lib/server/booking/event.ts';
import { lessonPlace } from '../../../../frontend/lib/shared/lesson-mode.ts';
import { OFFICE_ADDRESS } from '../../../../frontend/lib/shared/contact.ts';

const ROOM = 'https://meet.google.com/abc-defg-hij';
const booking = {
  name: 'דנה', subject: 'מתמטיקה', request: '', level: 'כיתה ח', phone: '0501234567',
  email: 'p@example.com', start: '2027-06-01T10:00:00+03:00', end: '2027-06-01T11:30:00+03:00', durationMin: 90,
};

test('the calendar event says the mode in its title and puts the room in its location', () => {
  const ev = bookingEvent(booking, lessonPlace('online', ROOM));
  assert.equal(ev.summary, 'שיעור — דנה — מתמטיקה — אונליין');
  assert.equal(ev.location, ROOM);
  assert.ok(ev.description.includes(`📍 אונליין (Google Meet) — ${ROOM}`));
  assert.deepEqual(ev.start, { dateTime: booking.start, timeZone: 'Asia/Jerusalem' });
  assert.equal(ev.colorId, '6');
});

test('an in-person event is located at the office', () => {
  const ev = bookingEvent(booking, lessonPlace('in_person', null));
  assert.equal(ev.summary, 'שיעור — דנה — מתמטיקה — פנים מול פנים');
  assert.equal(ev.location, OFFICE_ADDRESS);
});

test('an event with nowhere to point has no location, and its title is unchanged', () => {
  const ev = bookingEvent(booking, lessonPlace(null, null));
  assert.equal(ev.summary, 'שיעור — דנה — מתמטיקה');
  assert.equal('location' in ev, false);
});

test('a booking without a topic leaves no empty part in the title or description', () => {
  const ev = bookingEvent({ ...booking, subject: '' }, lessonPlace('online', ROOM));
  assert.equal(ev.summary, 'שיעור — דנה — אונליין');
  assert.ok(!ev.description.includes('📖'));
});
