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

test('invalid intake and week counts are rejected before booking', async t => {
  const { db, book } = await fixture(t);
  assert.equal((await book({ intake: { materialLinks: 'https://example.test/document' } })).status, 400);
  assert.equal((await book({ weeks: 13 })).status, 400);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM bookings_v2').get().n, 0);
});

test('three weekly lessons get their own charges, calendars and intake, with only the first queued', async t => {
  const { db, book, calendar, mail } = await fixture(t, true);
  const response = await book({ weeks: 3, intake: { goals: 'תרגול' } });
  assert.equal(response.status, 200);
  const rows = db.prepare('SELECT id, start, series_id, calendar_event_id FROM bookings_v2 ORDER BY id').all();
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map(row => row.series_id), Array(3).fill(rows[0].id));
  assert.deepEqual(rows.map(row => row.start), [
    '2099-03-22T08:00:00.000Z', '2099-03-29T07:00:00.000Z', '2099-04-05T07:00:00.000Z',
  ]);
  assert.deepEqual(rows.map(row => row.calendar_event_id), ['fake-event-1', 'fake-event-2', 'fake-event-3']);
  assert.equal(calendar().length, 3);
  const familyMail = mail().filter(m => m.to === 'learner@example.test');
  assert.equal(familyMail.length, 1);
  assert.match(familyMail[0].subject, /3 שיעורים שבועיים/);
  const tutorMail = mail().filter(m => m.to === 'owner@example.test');
  assert.equal(tutorMail.length, 1);
  assert.match(tutorMail[0].subject, /3 שיעורים חדשים/);
  assert.match(tutorMail[0].text, /3 שיעורים שבועיים/);
  assert.deepEqual(db.prepare('SELECT booking_id, amount_agorot FROM payments ORDER BY id').all()
    .map(row => [row.booking_id, row.amount_agorot]), rows.map(row => [row.id, 21500]));
  assert.deepEqual(snapshots(db).map(row => row.goals), ['תרגול', 'תרגול', 'תרגול']);
  assert.deepEqual(db.prepare('SELECT booking_id FROM native_lesson_jobs').all().map(row => row.booking_id), [rows[0].id]);
});

test('a conflict in the second week reports the date and leaves no series rows', async t => {
  const { db, book } = await fixture(t);
  assert.equal((await book(second)).status, 200);
  const response = await book({ weeks: 3, email: 'another@example.test', name: 'אחר' });
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /29[./]03[./]2099/);
  for (const table of ['accounts', 'students_v2', 'bookings_v2', 'payments', 'native_lesson_jobs']) {
    assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n, 1, table);
  }
});

test('a charge failure after enrollment rolls back the series without publishing a portal file', async t => {
  const { db, book, dataDir, mail, calendar } = await fixture(t, true);
  db.exec(`CREATE TRIGGER fail_second_charge BEFORE INSERT ON payments
    WHEN (SELECT COUNT(*) FROM payments) = 1 BEGIN SELECT RAISE(ABORT, 'test charge failure'); END`);
  const response = await book({ weeks: 3 });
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
  assert.equal(current.calendar_event_id, 'fake-event-3');
  assert.ok(mail().some(m => /הועבר אליך/.test(m.subject)), 'teacher ids distinguish tutors sharing a name and mailbox');
});

test('a weekly hold discloses its scope after inbox proof and concurrent confirmations book it once', async t => {
  const { db, book, post, mail, calendar } = await fixture(t, true);
  assert.equal((await book()).status, 200);
  const held = await book({ ...second, weeks: 3, intake: { goals: 'להתכונן לבגרות' } });
  assert.deepEqual(await held.json(), { ok: true, awaitingConfirmation: true, emailed: true });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM payments').get().n, 1);
  assert.equal(snapshots(db).length, 1);

  const confirmation = mail().find(m => m.to === 'learner@example.test' && m.text.includes('/confirm-booking?t='));
  const link = new URL(confirmation.text.match(/https?:\/\/[^\s]+\/confirm-booking\?t=[^\s]+/)[0]);
  const page = await fetch(link);
  assert.match(await page.text(), /3 שיעורים שבועיים/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM bookings_v2').get().n, 1);
  const confirm = () => post('book', { confirm: link.searchParams.get('t') });
  const [a, b] = await Promise.all([confirm(), confirm()]);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  const receipt = await a.json();
  assert.deepEqual(receipt, await b.json());
  assert.equal(receipt.occurrences.length, 3);
  assert.deepEqual(await (await confirm()).json(), receipt);
  assert.doesNotMatch(db.prepare('SELECT body FROM pending_bookings').get().body, /\/enter#/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM payments').get().n, 4);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM native_lesson_jobs').get().n, 2);
  assert.equal(snapshots(db).filter(row => row.goals === 'להתכונן לבגרות').length, 3);
  assert.equal(calendar().length, 4);
  assert.equal(mail().filter(m => m.to === 'learner@example.test' && /3 שיעורים שבועיים/.test(m.subject)).length, 1);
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
