import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, second, session } from './booking-wiring-fixture.mjs';

for (const action of ['cancel', 'move', 'cancel with read-only access']) {
  test(`established event missing from its calendar: ${action}`, async t => {
    const readOnly = action.includes('read-only');
    const { db, book, post, calendar } = await fixture(t, true, {
      FAKE_BOOKING_EVENT_DISAPPEARED: '1', FAKE_BOOKING_ACCESS_ROLE: readOnly ? 'reader' : 'owner',
    });
    const cookie = session(await book());
    const original = db.prepare('SELECT * FROM bookings_v2').get();
    assert.ok(original.calendar_event_id);
    assert.equal(original.event_create_pending, 0);
    if (action === 'move') {
      // A reconfigured tutor calendar makes this move a cross-calendar transfer.
      db.prepare('UPDATE teachers SET calendar_id=? WHERE id=?').run('new@example.test', original.teacher_id);
    }
    const before = calendar().length;
    const result = await post('bookings', { action: action === 'move' ? 'move' : 'cancel',
      bookingId: original.id, newStart: second.start }, cookie);
    assert.equal(result.status, 200);
    const row = db.prepare('SELECT * FROM bookings_v2 WHERE id=?').get(original.id);
    assert.deepEqual(calendar().slice(before).map(r => r.method), action === 'move' ? ['DELETE', 'GET', 'POST'] : ['DELETE', 'GET']);
    if (action === 'move') {
      assert.equal(row.event_calendar_id, 'new@example.test');
      assert.equal(row.calendar_event_id, JSON.parse(calendar().at(-1).body).id);
      assert.equal(row.event_create_pending, 0);
    } else {
      assert.equal(row.status, 'cancelled');
      assert.equal(row.calendar_event_id, readOnly ? original.calendar_event_id : null);
    }
  });
}

for (const action of ['cancel', 'move', 'cancel with lost write access']) {
  test(`a replacement that failed before insertion can reconcile on ${action}`, async t => {
    const lostAccess = action.includes('lost write access');
    const { db, book, post, calendar } = await fixture(t, true, {
      FAKE_BOOKING_FAIL_BEFORE_INSERT: '1', FAKE_BOOKING_ACCESS_ROLE: lostAccess ? 'reader' : 'writer',
    });
    db.exec("UPDATE teachers SET calendar_id='other@example.test', busy_ics='http://127.0.0.1:1/other.ics' WHERE id=2");
    const cookie = session(await book());
    const booking = db.prepare('SELECT id, student_id FROM bookings_v2').get();
    const row = () => db.prepare('SELECT * FROM bookings_v2 WHERE id=?').get(booking.id);
    assert.equal((await book({ ...second, email: 'other@example.test' })).status, 200);
    db.prepare('UPDATE enrollments SET teacher_id=2 WHERE student_id=?').run(booking.student_id);
    const move = () => post('bookings', { action: 'move', bookingId: booking.id, newStart: second.start }, cookie);
    assert.equal((await move()).status, 200);
    const pending = row();
    assert.equal(pending.event_create_pending, 1);
    const before = calendar().length;
    if (action === 'move') {
      db.exec("UPDATE teachers SET calendar_id='third@example.test' WHERE id=2");
      assert.equal((await move()).status, 200);
      assert.equal(row().event_calendar_id, 'third@example.test');
      assert.notEqual(row().calendar_event_id, pending.calendar_event_id);
    } else {
      assert.equal((await post('bookings', { action: 'cancel', bookingId: booking.id }, cookie)).status, 200);
      assert.equal(row().calendar_event_id, lostAccess ? pending.calendar_event_id : null);
    }
    assert.equal(row().event_create_pending, lostAccess ? 1 : 0);
    const calls = calendar().slice(before);
    assert.deepEqual(calls.map(r => r.method), action === 'move' ? ['DELETE', 'GET', 'POST'] : ['DELETE', 'GET']);
    assert.ok(calls[0].url.endsWith('/events/' + pending.calendar_event_id));
    assert.ok(calls[1].url.startsWith(calls[0].url.split('/events/')[0] + '/events?'));
  });
}
