import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fixture, second, session } from './booking-wiring-fixture.mjs';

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
