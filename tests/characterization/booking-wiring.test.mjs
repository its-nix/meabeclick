import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout } from 'node:timers/promises';
import { startServer } from './harness.mjs';

const first = { start: '2099-03-22T10:00:00+02:00', end: '2099-03-22T11:30:00+02:00' };
const second = { start: '2099-03-29T10:00:00+03:00', end: '2099-03-29T11:30:00+03:00' };

async function fixture(t, fakeGoogle = false, env = {}) {
  const server = await startServer({ fakeGoogle, fakeMail: fakeGoogle, env });
  const db = new DatabaseSync(server.dbPath);
  t.after(async () => { db.close(); await server.stop(); });
  const post = (path, body, cookie) => fetch(`${server.baseUrl}/api/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(body),
  });
  const book = (over, cookie) => post('book', {
    name: 'תלמידה לדוגמה', level: 'כיתה י', phone: '0501234567', email: 'learner@example.test',
    durationMin: 90, mode: 'online', ...first, ...over,
  }, cookie);
  const calendar = () => server.googleRequests().filter(r => r.url.includes('/calendar/v3/calendars/'));
  return { ...server, db, book, post, calendar };
}

const session = response => response.headers.getSetCookie().find(c => c.startsWith('maab_family=')).split(';')[0];
const snapshots = db => db.prepare('SELECT intake_json FROM booking_intake_snapshots ORDER BY booking_id')
  .all().map(row => JSON.parse(row.intake_json));

test('guest booking stores intake on the learner and freezes it for the lesson', async t => {
  const { db, book } = await fixture(t);
  const response = await book({ intake: { bagrutUnits: 5, schoolTopics: 'משוואות ריבועיות' }, request: 'להתכונן לשיעור' });
  assert.equal(response.status, 200);
  const saved = db.prepare('SELECT grade, bagrut_units, school_topics FROM learner_intake').get();
  assert.deepEqual({ ...saved }, { grade: 'כיתה י', bagrut_units: 5, school_topics: 'משוואות ריבועיות' });
  assert.equal(snapshots(db)[0].schoolTopics, saved.school_topics);
  assert.equal(db.prepare('SELECT text FROM lesson_requests').get().text, 'להתכונן לשיעור');
});

test('signed-in intake prefill and partial updates preserve earlier snapshots', async t => {
  const { baseUrl, db, book } = await fixture(t);
  const cookie = session(await book({ intake: { schoolTopics: 'משוואות ריבועיות', goals: 'הכנה למבחן' } }));
  const page = await fetch(`${baseUrl}/booking`, { headers: { Cookie: cookie } });
  assert.match(await page.text(), /משוואות ריבועיות/);
  const guestPage = await fetch(`${baseUrl}/booking`);
  assert.doesNotMatch(await guestPage.text(), /משוואות ריבועיות/);

  assert.equal((await book({ ...second, intake: { goals: 'שיפור הציון' } }, cookie)).status, 200);
  assert.deepEqual(snapshots(db).map(row => [row.schoolTopics, row.goals]), [
    ['משוואות ריבועיות', 'הכנה למבחן'], ['משוואות ריבועיות', 'שיפור הציון'],
  ]);
  const third = { start: '2099-04-05T10:00:00+03:00', end: '2099-04-05T11:30:00+03:00' };
  assert.equal((await book({ ...third, intake: { intake_clear: ['goals'] } }, cookie)).status, 200);
  assert.equal(snapshots(db)[2].goals, null);
  assert.equal(snapshots(db)[2].schoolTopics, 'משוואות ריבועיות');
});

test('invalid intake and recurring requests are rejected before booking', async t => {
  const { db, book } = await fixture(t);
  assert.equal((await book({ intake: { materialLinks: 'https://example.test/document' } })).status, 400);
  for (const weeks of [2, 3, 12]) assert.equal((await book({ weeks })).status, 400);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM pending_bookings').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM bookings_v2').get().n, 0);
});

test('a charge failure after enrollment rolls back the booking without publishing a portal file', async t => {
  const { db, book, dataDir, mail, calendar } = await fixture(t, true);
  db.exec(`CREATE TRIGGER fail_charge BEFORE INSERT ON payments
    BEGIN SELECT RAISE(ABORT, 'test charge failure'); END`);
  const response = await book();
  assert.equal(response.status, 500);
  for (const table of ['accounts', 'students_v2', 'bookings_v2', 'payments', 'booking_intake_snapshots']) {
    assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n, 0, table);
  }
  assert.deepEqual(await readdir(join(dataDir, 'portal')), []);
  assert.deepEqual(calendar(), []);
  assert.deepEqual(mail(), []);
});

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
  assert.equal(JSON.parse(patch.body).start.dateTime, '2099-03-29T07:00:00.000Z');
  assert.deepEqual(mail().filter(m => /הועבר/.test(m.subject)).map(m => m.to).sort(),
    ['learner@example.test', 'owner@example.test']);
});

test('assignment preview identifies continuity only in the matching family session', async t => {
  const { baseUrl, db, book, post } = await fixture(t);
  const cookie = session(await book());
  const { code } = db.prepare('SELECT code FROM students_v2').get();
  const input = { start: second.start, durationMin: 90, mode: 'online', studentCode: code };
  const signedIn = await post('booking-preview', input, cookie);
  assert.equal(signedIn.status, 200);
  const { assignment } = await signedIn.json();
  assert.equal(assignment.continuity, true);
  assert.equal(assignment.teacherId, db.prepare('SELECT teacher_id FROM bookings_v2').get().teacher_id);
  const guest = await post('booking-preview', { ...input, email: 'learner@example.test' });
  assert.equal(guest.status, 200);
  assert.equal((await guest.json()).assignment.continuity, false);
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

test('a single lesson hold shows its price and concurrent confirmations book it once', async t => {
  const { db, book, post, mail, calendar } = await fixture(t, true);
  assert.equal((await book()).status, 200);
  const held = await book({ ...second, end: '2099-03-29T10:45:00+03:00', durationMin: 45, intake: { goals: 'להתכונן לבגרות' } });
  assert.deepEqual(await held.json(), { ok: true, awaitingConfirmation: true, emailed: true });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM payments').get().n, 1);
  assert.equal(snapshots(db).length, 1);

  const confirmation = mail().find(m => m.to === 'learner@example.test' && m.text.includes('/confirm-booking?t='));
  const link = new URL(confirmation.text.match(/https?:\/\/[^\s]+\/confirm-booking\?t=[^\s]+/)[0]);
  const page = await fetch(link);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /לאשר את השיעור/);
  assert.match(html, /<dt\b[^>]*>מחיר<\/dt>\s*<dd\b[^>]*>(?:<bdi>)?₪120(?:<\/bdi>)?<\/dd>/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM bookings_v2').get().n, 1);
  const confirm = () => post('book', { confirm: link.searchParams.get('t') });
  const [a, b] = await Promise.all([confirm(), confirm()]);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  const receipt = await a.json();
  assert.deepEqual(receipt, await b.json());
  assert.equal(receipt.occurrences, undefined);
  assert.deepEqual(await (await confirm()).json(), receipt);
  assert.doesNotMatch(db.prepare('SELECT body FROM pending_bookings').get().body, /\/enter#/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM payments').get().n, 2);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM native_lesson_jobs').get().n, 2);
  assert.equal(snapshots(db).filter(row => row.goals === 'להתכונן לבגרות').length, 1);
  assert.equal(calendar().length, 2);
  assert.equal(mail().filter(m => m.to === 'learner@example.test' && /שיעור/.test(m.subject)).length, 3);
});


test('retiring recurring booking releases legacy holds and preserves confirmed lessons', async t => {
  const { db, book, post, mail } = await fixture(t, true);
  const { sql } = await import('../../src/lib/server/migrations/075_expire_recurring_booking_holds.ts');
  assert.equal((await book()).status, 200);
  const first = db.prepare('SELECT id, calendar_event_id FROM bookings_v2').get();
  db.prepare('UPDATE bookings_v2 SET series_id = id WHERE id = ?').run(first.id);

  assert.equal((await (await book(second)).json()).awaitingConfirmation, true);
  const message = mail().find(m => m.text.includes('/confirm-booking?t='));
  const token = new URL(message.text.match(/https?:\/\/[^\s]+\/confirm-booking\?t=[^\s]+/)[0]).searchParams.get('t');
  const pending = db.prepare('SELECT id FROM pending_bookings').get();
  db.prepare("UPDATE pending_bookings SET body = json_set(body, '$.weeks', 3) WHERE id = ?").run(pending.id);
  const later = { start: '2099-04-05T10:00:00+03:00', end: '2099-04-05T11:30:00+03:00' };
  db.prepare('INSERT INTO booking_hold_slots (hold_id, start, "end") VALUES (?, ?, ?)').run(pending.id, later.start, later.end);

  await book({ ...later, start: '2099-04-12T10:00:00+03:00', end: '2099-04-12T11:30:00+03:00' });
  const activeHolds = () => db.prepare("SELECT id FROM pending_bookings WHERE expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now') ORDER BY id").all().map(row => row.id);
  assert.deepEqual(activeHolds(), [pending.id, pending.id + 1]);
  assert.equal((await post('book', { confirm: token })).status, 410, 'a legacy token cannot book even before expiry');
  assert.equal((await book({ ...later, name: 'אחר', email: 'different@example.test' })).status, 409);
  db.exec(sql);
  assert.deepEqual(activeHolds(), [pending.id + 1]);
  assert.equal((await post('book', { confirm: token })).status, 410);
  assert.equal((await book({ ...later, name: 'אחר', email: 'different@example.test' })).status, 200);
  assert.deepEqual({ ...db.prepare('SELECT status, series_id, calendar_event_id FROM bookings_v2 WHERE id = ?').get(first.id) },
    { status: 'confirmed', series_id: first.id, calendar_event_id: first.calendar_event_id });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM payments WHERE booking_id = ?').get(first.id).n, 1);
});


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

test('confirmation of a legacy hold with an unusable enrollment email returns 400 and writes no charge', async t => {
  const { db, book, post, mail } = await fixture(t, true);
  assert.equal((await book()).status, 200);
  assert.equal((await (await book({ ...second })).json()).awaitingConfirmation, true);
  const message = mail().find(m => m.text.includes('/confirm-booking?t='));
  const token = new URL(message.text.match(/https?:\/\/[^\s]+\/confirm-booking\?t=[^\s]+/)[0]).searchParams.get('t');
  // Confirmation reads the saved booking directly, bypassing new-request email validation.
  db.exec(`UPDATE accounts SET email='legacy-address' WHERE email='learner@example.test';
    UPDATE pending_bookings SET body=json_set(body,'$.email','legacy-address')`);
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await post('book', { confirm: token });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, 'צריך כתובת מייל כדי לשלוח את הקישור לדף האישי');
  }
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM bookings_v2').get().n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM payments').get().n, 1);
});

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

test('move availability uses the owned booking duration and excludes learner conflicts across tutors', async t => {
  const { db, book, baseUrl } = await fixture(t);
  const cookie = session(await book());
  const booking = db.prepare('SELECT id,student_id FROM bookings_v2').get();
  const foreign = session(await book({ ...second, email: 'foreign@example.test' }));
  const slots = auth => fetch(`${baseUrl}/api/availability?bookingId=${booking.id}&duration=45`, {
    headers: auth ? { Cookie: auth } : {},
  });
  assert.equal((await slots()).status, 401);
  assert.equal((await slots(foreign)).status, 404);
  const res = await slots(cookie);
  assert.equal(res.status, 200);
  const offered = (await res.json()).slots;
  assert.ok(offered.length > 1);
  assert.ok(offered.every(s => Date.parse(s.end) - Date.parse(s.start) === 90 * 60000));
  const conflict = offered[0];
  db.prepare(`INSERT INTO bookings_v2 (student_id, teacher_id, start, "end", duration, at, status)
    VALUES (?, 2, ?, ?, 90, ?, 'confirmed')`).run(booking.student_id, conflict.start, conflict.end, conflict.start);
  const remaining = (await (await slots(cookie)).json()).slots;
  assert.ok(remaining.length);
  assert.ok(remaining.every(s => Date.parse(s.end) <= Date.parse(conflict.start) || Date.parse(s.start) >= Date.parse(conflict.end)));
});
