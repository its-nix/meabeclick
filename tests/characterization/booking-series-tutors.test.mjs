// tests/characterization/booking-series-tutors.test.mjs
//
// Weekly series across tutors: one tutor for every week, a second tutor when
// the first is busy in one week, no split across tutors, held weeks blocking
// competing guests, and a confirmation rolled back then retried. Synthetic
// families and dates only. Nikol is tutor 1; Lior (tutor 2) takes bookings
// once his busy feed is refused, as in per-tutor-booking.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { startServer } from './harness.mjs';

const NIKOL = 1, LIOR = 2;
const slot = (day, offset) => ({ start: `2027-${day}T10:00:00${offset}`, end: `2027-${day}T11:30:00${offset}` });
const MAR_01 = slot('03-01', '+02:00');
const SERIES = slot('03-15', '+02:00');
const WEEK_2 = slot('03-22', '+02:00');
const WEEK_3 = slot('03-29', '+03:00');
const APR_12 = slot('04-12', '+03:00');
const APR_19 = slot('04-19', '+03:00');
const TAKEN = { error: 'השעה הזו כבר תפוסה' };

function run(dbPath, sql, ...params) {
  const db = new DatabaseSync(dbPath);
  try { db.prepare(sql).run(...params); } finally { db.close(); }
}
function rows(dbPath, sql, ...params) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try { return db.prepare(sql).all(...params); } finally { db.close(); }
}
const liorTakesBookings = dbPath => run(dbPath,
  `UPDATE teachers SET calendar_id = 'lior-lessons@example.com', busy_ics = 'https://127.0.0.1:1/lior.ics' WHERE id = ?`, LIOR);
const tutorsOf = (dbPath, email) => rows(dbPath, `
  SELECT b.teacher_id AS t FROM bookings_v2 b
    JOIN students_v2 s ON s.id = b.student_id JOIN accounts a ON a.id = s.account_id
   WHERE a.email = ? AND b.status = 'confirmed' ORDER BY b.start`, email).map(r => r.t);
const bookingCount = dbPath => rows(dbPath, 'SELECT COUNT(*) AS n FROM bookings_v2')[0].n;
const confirmToken = (id, expMs) => {
  const payload = `p.${id}.${expMs}`;
  return `${payload}.${createHmac('sha256', 'test-secret-not-a-real-one').update(payload).digest('base64url')}`;
};
const book = (baseUrl, email, when, over = {}) => fetch(`${baseUrl}/api/book`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ name: 'דנה', subject: 'מתמטיקה', level: 'כיתה ח', phone: '0501234567',
    email, durationMin: 90, ...when, ...over }),
});
const confirm = (baseUrl, token) => fetch(`${baseUrl}/api/book`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: token }),
});

test('a series that Nikol cannot cover in one week moves to Lior for every week', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    assert.equal((await book(baseUrl, 'busy@example.com', WEEK_3, { name: 'אחר' })).status, 200);
    liorTakesBookings(dbPath);
    const response = await book(baseUrl, 'dana@example.com', SERIES, { weeks: 3 });
    assert.equal(response.status, 200, await response.clone().text());
    assert.deepEqual(tutorsOf(dbPath, 'dana@example.com'), [LIOR, LIOR, LIOR]);
    assert.deepEqual(tutorsOf(dbPath, 'busy@example.com'), [NIKOL]);
  } finally { await stop(); }
});

test('a series with no single tutor free every week is refused with the week, never split', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    assert.equal((await book(baseUrl, 'nikol-w2@example.com', WEEK_2, { name: 'אחר' })).status, 200);
    assert.equal((await book(baseUrl, 'nikol-w3@example.com', WEEK_3, { name: 'אחר' })).status, 200);
    liorTakesBookings(dbPath);
    assert.equal((await book(baseUrl, 'lior-w3@example.com', WEEK_3, { name: 'אחר' })).status, 200);
    const before = bookingCount(dbPath);

    const response = await book(baseUrl, 'dana@example.com', SERIES, { weeks: 3 });
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /29\.03\.2027/);
    assert.equal(bookingCount(dbPath), before, 'no week of the series was booked');
    assert.deepEqual(rows(dbPath, 'SELECT COUNT(*) AS n FROM accounts WHERE email = ?', 'dana@example.com')[0].n, 0);
  } finally { await stop(); }
});

test('a held series blocks its weeks for a competing guest until the family confirms', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    assert.equal((await book(baseUrl, 'dana@example.com', MAR_01)).status, 200);
    const held = await book(baseUrl, 'dana@example.com', APR_12, { weeks: 3 });
    assert.equal((await held.json()).awaitingConfirmation, true);
    assert.equal(rows(dbPath, 'SELECT COUNT(*) AS n FROM booking_hold_slots')[0].n, 3);

    assert.deepEqual(await (await book(baseUrl, 'eve@example.com', APR_19, { name: 'איב' })).json(), TAKEN);
    assert.deepEqual(rows(dbPath, 'SELECT COUNT(*) AS n FROM accounts WHERE email = ?', 'eve@example.com')[0].n, 0);

    const [hold] = rows(dbPath, 'SELECT id, expires_at FROM pending_bookings WHERE status = ?', 'pending');
    const answer = await confirm(baseUrl, confirmToken(hold.id, Date.parse(hold.expires_at)));
    assert.equal(answer.status, 200, await answer.clone().text());
    assert.equal((await answer.json()).occurrences.length, 3);
    assert.deepEqual(tutorsOf(dbPath, 'dana@example.com'), [NIKOL, NIKOL, NIKOL, NIKOL]);
  } finally { await stop(); }
});

test('a returning family series never falls back to another tutor: their tutor busy in one week refuses the series', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    assert.equal((await book(baseUrl, 'dana@example.com', MAR_01)).status, 200);
    assert.equal((await book(baseUrl, 'busy@example.com', WEEK_3, { name: 'אחר' })).status, 200);
    liorTakesBookings(dbPath);
    const response = await book(baseUrl, 'dana@example.com', SERIES, { weeks: 3 });
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /29\.03\.2027/);
    assert.equal(rows(dbPath, 'SELECT COUNT(*) AS n FROM pending_bookings')[0].n, 0, 'nothing was held');
    assert.deepEqual(tutorsOf(dbPath, 'dana@example.com'), [NIKOL], 'never handed to Lior');
  } finally { await stop(); }
});

test('a held series is assigned to the tutor free every week and confirms with that tutor', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    assert.equal((await book(baseUrl, 'dana@example.com', MAR_01)).status, 200);
    liorTakesBookings(dbPath);
    const held = await book(baseUrl, 'dana@example.com', APR_12, { weeks: 3 });
    assert.equal(held.status, 200, await held.clone().text());
    const [hold] = rows(dbPath, 'SELECT id, teacher_id, expires_at FROM pending_bookings WHERE status = ?', 'pending');
    assert.equal(hold.teacher_id, NIKOL);
    assert.equal(rows(dbPath, 'SELECT COUNT(*) AS n FROM booking_hold_slots WHERE hold_id = ?', hold.id)[0].n, 3);

    const answer = await confirm(baseUrl, confirmToken(hold.id, Date.parse(hold.expires_at)));
    assert.equal(answer.status, 200, await answer.clone().text());
    assert.deepEqual(tutorsOf(dbPath, 'dana@example.com'), [NIKOL, NIKOL, NIKOL, NIKOL]);
  } finally { await stop(); }
});

test('a failed held-series confirmation rolls back every week and a retry books each week once', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    assert.equal((await book(baseUrl, 'dana@example.com', MAR_01)).status, 200);
    assert.equal((await book(baseUrl, 'dana@example.com', APR_12, { weeks: 3 })).status, 200);
    const [hold] = rows(dbPath, 'SELECT id, expires_at FROM pending_bookings WHERE status = ?', 'pending');
    const token = confirmToken(hold.id, Date.parse(hold.expires_at));

    run(dbPath, `CREATE TRIGGER fail_second_series_charge BEFORE INSERT ON payments
      WHEN (SELECT COUNT(*) FROM payments) = 2 BEGIN SELECT RAISE(ABORT, 'test charge failure'); END`);
    assert.equal((await confirm(baseUrl, token)).status, 500);
    assert.equal(bookingCount(dbPath), 1, 'only the earlier lesson remains');
    assert.equal(rows(dbPath, 'SELECT COUNT(*) AS n FROM payments')[0].n, 1);
    assert.equal(rows(dbPath, 'SELECT status FROM pending_bookings WHERE id = ?', hold.id)[0].status, 'pending');

    run(dbPath, 'DROP TRIGGER fail_second_series_charge');
    const retry = await confirm(baseUrl, token);
    assert.equal(retry.status, 200, await retry.clone().text());
    assert.equal((await retry.json()).occurrences.length, 3);
    assert.equal(bookingCount(dbPath), 4);
    assert.equal(rows(dbPath, 'SELECT COUNT(*) AS n FROM payments')[0].n, 4);
    assert.deepEqual(tutorsOf(dbPath, 'dana@example.com'), [NIKOL, NIKOL, NIKOL, NIKOL]);
  } finally { await stop(); }
});

function tutorCookie(id) {
  const payload = `${id}.${Date.now() + 60_000}`;
  const signature = createHmac('sha256', 'test-secret-not-a-real-one').update(`tutor:${payload}`).digest('base64url');
  return `maab_session=${payload}.${signature}`;
}
const bookAsTutor = (baseUrl, cookie, email, when, weeks) => fetch(`${baseUrl}/api/book`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
  body: JSON.stringify({ name: 'דנה', subject: 'מתמטיקה', level: 'כיתה ח', phone: '0501234567',
    email, durationMin: 90, weeks, ...when }),
});

test('a tutor books a weekly series only for their own enrolled student, and every week stays with them', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    assert.equal((await book(baseUrl, 'dana@example.com', MAR_01)).status, 200);
    liorTakesBookings(dbPath);
    const before = bookingCount(dbPath);
    const notHers = await bookAsTutor(baseUrl, tutorCookie(LIOR), 'dana@example.com', SERIES, 3);
    assert.equal(notHers.status, 404);
    assert.equal(bookingCount(dbPath), before, 'nothing booked for a student Lior does not teach');

    run(dbPath, 'UPDATE enrollments SET teacher_id = ? WHERE student_id = (SELECT student_id FROM bookings_v2 ORDER BY id LIMIT 1)', LIOR);
    const hers = await bookAsTutor(baseUrl, tutorCookie(LIOR), 'dana@example.com', SERIES, 3);
    assert.equal(hers.status, 200, await hers.clone().text());
    assert.deepEqual(tutorsOf(dbPath, 'dana@example.com'), [NIKOL, LIOR, LIOR, LIOR]);
  } finally { await stop(); }
});

test('a tutor series refused for their own busy week names that week and never moves to the other tutor', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    assert.equal((await book(baseUrl, 'dana@example.com', MAR_01)).status, 200);
    run(dbPath, 'UPDATE enrollments SET teacher_id = ? WHERE student_id = (SELECT student_id FROM bookings_v2 ORDER BY id LIMIT 1)', LIOR);
    liorTakesBookings(dbPath);
    assert.equal((await bookAsTutor(baseUrl, tutorCookie(LIOR), 'dana@example.com', WEEK_3, 1)).status, 200);
    const before = bookingCount(dbPath);
    const busy = await bookAsTutor(baseUrl, tutorCookie(LIOR), 'dana@example.com', SERIES, 3);
    assert.equal(busy.status, 409);
    assert.match((await busy.json()).error, /29\.03\.2027/);
    assert.equal(bookingCount(dbPath), before);
    assert.deepEqual(tutorsOf(dbPath, 'dana@example.com'), [NIKOL, LIOR], 'the earlier lesson and the single Lior week only');
  } finally { await stop(); }
});

test('a cleared intake field survives a known-email series hold into every confirmed week', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    assert.equal((await book(baseUrl, 'dana@example.com', { ...MAR_01, intake: { goals: 'הכנה למבחן' } })).status, 200);
    const held = await book(baseUrl, 'dana@example.com', { ...APR_12, weeks: 2, intake: { intake_clear: ['goals'] } });
    assert.equal(held.status, 200);
    const [hold] = rows(dbPath, 'SELECT id, expires_at FROM pending_bookings WHERE status = ?', 'pending');
    const answer = await confirm(baseUrl, confirmToken(hold.id, Date.parse(hold.expires_at)));
    assert.equal(answer.status, 200, await answer.clone().text());
    const snapshots = rows(dbPath, 'SELECT intake_json FROM booking_intake_snapshots ORDER BY booking_id')
      .map(r => JSON.parse(r.intake_json));
    assert.deepEqual(snapshots.map(s => s.goals), ['הכנה למבחן', null, null]);
    assert.equal(rows(dbPath, 'SELECT goals FROM learner_intake')[0].goals, null);
  } finally { await stop(); }
});
