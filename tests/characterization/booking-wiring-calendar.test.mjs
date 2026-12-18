import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout } from 'node:timers/promises';
import { fixture, second, session } from './booking-wiring-fixture.mjs';

test('cancel deletes the stored calendar event without changing the paid charge', async t => {
  const { db, book, post, calendar, mail } = await fixture(t, true);
  const cookie = session(await book());
  const charge = db.prepare('SELECT id, booking_id FROM payments').get();
  db.prepare("UPDATE payments SET status = 'paid' WHERE id = ?").run(charge.id);
  const response = await post('bookings', { action: 'cancel', bookingId: charge.booking_id }, cookie);
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).paidChargeIdsNeedingReview, [charge.id]);
  assert.equal(db.prepare('SELECT status FROM payments').get().status, 'paid');
  assert.ok(calendar().some(r => r.method === 'DELETE' && r.url.endsWith('/events/fake-event-1')));
  const notices = mail().filter(m => /בוטל/.test(m.subject));
  assert.deepEqual(notices.map(m => m.to).sort(), ['learner@example.test', 'owner@example.test']);
  assert.match(notices.find(m => m.to === 'owner@example.test').text, new RegExp(`#${charge.id}\\b`));
});

test('move patches the stored calendar event when the tutor stays the same', async t => {
  const { db, book, post, calendar, mail } = await fixture(t, true);
  const cookie = session(await book());
  const bookingId = db.prepare('SELECT id FROM bookings_v2').get().id;
  const response = await post('bookings', { action: 'move', bookingId, newStart: second.start }, cookie);
  assert.equal(response.status, 200);
  const patch = calendar().find(r => r.method === 'PATCH' && r.url.endsWith('/events/fake-event-1'));
  assert.ok(patch);
  assert.equal(JSON.parse(patch.body).start.dateTime, new Date(second.start).toISOString());
  assert.deepEqual(mail().filter(m => /הועבר/.test(m.subject)).map(m => m.to).sort(),
    ['learner@example.test', 'owner@example.test']);
});

test('move to a different tutor replaces the event in the new calendar', async t => {
  const { db, book, post, calendar, mail } = await fixture(t, true);
  db.exec("UPDATE teachers SET calendar_id = 'other-calendar@example.test', busy_ics = 'http://127.0.0.1:1/other.ics', name = (SELECT name FROM teachers WHERE id = 1) WHERE id = 2");
  const cookie = session(await book());
  const bookingId = db.prepare('SELECT id FROM bookings_v2').get().id;
  assert.equal((await book({ ...second, email: 'other@example.test' })).status, 200);
  db.exec('UPDATE enrollments SET teacher_id = 2 WHERE student_id = (SELECT student_id FROM bookings_v2 WHERE id = 1)');

  const response = await post('bookings', { action: 'move', bookingId, newStart: second.start }, cookie);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).teacherId, 2);
  assert.ok(calendar().some(r => r.method === 'DELETE' && r.url.endsWith('/events/fake-event-1')));
  assert.match(calendar().at(-1).url, /other-calendar%40example.test\/events$/);
  const current = db.prepare('SELECT calendar_event_id FROM bookings_v2 WHERE id = ?').get(bookingId);
  assert.equal(current.calendar_event_id, JSON.parse(calendar().at(-1).body).id);
  assert.ok(mail().some(m => /הועבר אליך/.test(m.subject)), 'teacher ids distinguish tutors sharing a name and mailbox');
});

test('retrying a shared-calendar tutor change restores the new Meet room after a failed PATCH', async t => {
  const { db, book, post, calendar, mail } = await fixture(t, true, { FAKE_BOOKING_PATCH_FAILURES: '1' });
  const room = 'https://meet.google.com/abc-defg-hij';
  const cookie = session(await book());
  const booking = db.prepare('SELECT id, student_id, event_calendar_id FROM bookings_v2').get();
  db.prepare("UPDATE teachers SET busy_ics='http://127.0.0.1:1/other.ics', calendar_id=?, meet_url=? WHERE id=2").run(booking.event_calendar_id, room);
  assert.equal((await book({ ...second, email: 'other@example.test' })).status, 200);
  db.prepare('UPDATE enrollments SET teacher_id=2 WHERE student_id=?').run(booking.student_id);
  const move = () => post('bookings', { action: 'move', bookingId: booking.id, newStart: second.start }, cookie);
  assert.equal((await move()).status, 200);
  assert.equal(db.prepare('SELECT teacher_id FROM bookings_v2 WHERE id=?').get(booking.id).teacher_id, 2);
  const failure = db.prepare('SELECT message, start FROM calendar_failures ORDER BY id DESC LIMIT 1').get();
  assert.match(failure.message, /503/);
  assert.equal(new Date(failure.start).toISOString(), new Date(second.start).toISOString(), 'the tutor is told the moved time, not the old one');
  const notices = mail().length;
  assert.equal((await move()).status, 200);
  const patches = calendar().filter(r => r.method === 'PATCH');
  assert.equal(patches.length, 2);
  assert.equal(patches[1].url, patches[0].url);
  const retry = JSON.parse(patches[1].body);
  assert.equal(retry.location, room);
  assert.ok(retry.description.includes(room));
  assert.ok(retry.summary);
  assert.deepEqual(retry, JSON.parse(patches[0].body));
  assert.equal(mail().length, notices);
});

for (const recovery of ['retry move', 'cancel', 'legacy unlinked']) {
  test(`cross-calendar move preserves family state and event identity: ${recovery}`, async t => {
    const { db, book, post, calendar, mail } = await fixture(t, true, {
      FAKE_BOOKING_DELETE_FAILURES: recovery === 'cancel' ? '2' : '1',
      FAKE_BOOKING_LOSE_REPLACEMENT_RESPONSE: recovery === 'retry move' ? '1' : '',
    });
    db.exec("UPDATE teachers SET calendar_id='other-calendar@example.test', busy_ics='http://127.0.0.1:1/other.ics' WHERE id=2");
    const cookie = session(await book());
    const original = db.prepare('SELECT id, calendar_event_id, event_calendar_id FROM bookings_v2').get();
    const bookingId = original.id;
    const source = calendar()[0].url + '/' + original.calendar_event_id;
    assert.equal((await book({ ...second, email: 'other@example.test' })).status, 200);
    db.exec(`UPDATE enrollments SET teacher_id=2 WHERE student_id=(SELECT student_id FROM bookings_v2 WHERE id=1);
      UPDATE teachers SET calendar_id='reconfigured@example.test' WHERE id=1`);
    if (recovery === 'legacy unlinked') db.prepare('UPDATE bookings_v2 SET calendar_event_id=NULL, event_calendar_id=NULL WHERE id=?').run(bookingId);
    const move = () => post('bookings', { action: 'move', bookingId, newStart: second.start }, cookie);
    const cancel = () => post('bookings', { action: 'cancel', bookingId }, cookie);
    const row = () => db.prepare('SELECT * FROM bookings_v2 WHERE id=?').get(bookingId);
    const calls = calendar().length;
    assert.equal((await move()).status, 200);
    assert.equal(row().teacher_id, 2);
    assert.equal(row().start, new Date(second.start).toISOString());
    if (recovery === 'legacy unlinked') {
      assert.equal((await cancel()).status, 200);
      assert.equal(calendar().length, calls);
      return;
    }
    assert.deepEqual(calendar().slice(calls).map(r => [r.method, r.url]), [['DELETE', source]]);
    assert.equal(row().calendar_event_id, original.calendar_event_id);
    assert.equal(row().event_calendar_id, original.event_calendar_id);
    const failure = db.prepare('SELECT message, start FROM calendar_failures ORDER BY id DESC LIMIT 1').get();
    assert.match(failure.message, /503/);
    assert.equal(new Date(failure.start).toISOString(), row().start, 'the tutor is told the moved time');
    const notices = mail().length;
    if (recovery === 'cancel') {
      assert.equal((await cancel()).status, 200);
      assert.equal(calendar().at(-1).url, source);
      assert.equal(calendar().at(-1).method, 'DELETE');
      assert.equal(row().calendar_event_id, original.calendar_event_id, 'failed cancellation also retains its link');
      assert.equal(row().status, 'cancelled');
      const cancellationNotices = mail().length;
      assert.equal((await cancel()).status, 409, 'preserves the already-cancelled family outcome');
      assert.equal(calendar().at(-1).url, source);
      assert.equal(row().calendar_event_id, null);
      assert.equal(mail().length, cancellationNotices);
    } else {
      assert.equal((await move()).status, 200);
      const replacement = row().calendar_event_id;
      assert.match(replacement, /^[a-f0-9]{32}$/);
      assert.equal(row().event_create_pending, 1);
      assert.equal((await move()).status, 200);
      assert.equal(row().event_create_pending, 0);
      assert.equal(row().calendar_event_id, replacement);
      const writes = calendar().slice(calls + 1);
      assert.deepEqual(writes.map(r => r.method), ['DELETE', 'POST', 'POST', 'PATCH']);
      assert.equal(writes[0].url, source);
      for (const request of writes.slice(1, 3)) {
        assert.match(request.url, /other-calendar%40example.test\/events$/);
        assert.equal(JSON.parse(request.body).id, replacement);
      }
      assert.equal(mail().length, notices, 'calendar retries never repeat family or tutor mail');
      assert.equal((await cancel()).status, 200);
      assert.equal(calendar().at(-1).url, writes[1].url + '/' + replacement);
    }
  });
}

test('a cancellation during calendar creation deletes the new event', async t => {
  const { db, book, post, calendar } = await fixture(t, true, { FAKE_BOOKING_CALENDAR_DELAY_MS: '400' });
  const cookie = session(await book());
  const creating = book(second, cookie);
  for (let i = 0; i < 50 && calendar().length < 2; i++) await setTimeout(10);
  assert.equal(calendar().length, 2, 'the second calendar write is in flight');
  const bookingId = db.prepare('SELECT MAX(id) AS id FROM bookings_v2').get().id;
  const cancelling = post('bookings', { action: 'cancel', bookingId }, cookie);
  const [created, cancelled] = await Promise.all([creating, cancelling]);
  assert.equal(created.status, 200);
  assert.equal(cancelled.status, 200);
  assert.equal(db.prepare('SELECT status FROM bookings_v2 WHERE id = ?').get(bookingId).status, 'cancelled');
  assert.ok(calendar().some(r => r.method === 'DELETE' && r.url.endsWith('/events/fake-event-2')));
});
