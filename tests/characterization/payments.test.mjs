import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { startServer, familySession, login } from './harness.mjs';
import { bookableSlot } from '../booking-slot.mjs';

// An hour POST /api/book accepts, and the Israel date it falls on.
const SLOT = bookableSlot({ minutes: 90 });
const SLOT_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date(SLOT.start));

/**
 * Makes a student's lessons ones already given on `day` (YYYY-MM-DD): the
 * booking and the charge dated to it. /api/book refuses a past hour, so a
 * test books an upcoming one and then moves it.
 */
function givenOn(dbPath, code, day) {
  const db = new DatabaseSync(dbPath);
  try {
    const student = 'SELECT id FROM students_v2 WHERE code = ?';
    db.prepare(`UPDATE bookings_v2 SET start = ?, "end" = ? WHERE student_id = (${student})`)
      .run(`${day}T08:00:00.000Z`, `${day}T09:30:00.000Z`, code);
    db.prepare(`UPDATE payments SET date = ? WHERE student_id = (${student})`).run(day, code);
  } finally { db.close(); }
}

const booking = (over = {}) => ({
  name: 'דנה כהן', subject: 'מתמטיקה', level: 'כיתה י',
  phone: '0501234567', email: 'dana@example.com', durationMin: 90,
  ...SLOT,
  ...over,
});

const charges = (dbPath) => {
  const db = new DatabaseSync(dbPath);
  const rows = db.prepare(`SELECT * FROM payments ORDER BY id`).all();
  db.close();
  return rows;
};

test('a booking creates exactly one owed charge at the plan price', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const r = await fetch(`${baseUrl}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(booking()),
    });
    assert.equal(r.status, 200);

    const rows = charges(dbPath);
    assert.equal(rows.length, 1, 'exactly one charge per booking');
    assert.equal(rows[0].amount_agorot, 21500, '₪215 for a 90-minute lesson, in agorot');
    assert.equal(rows[0].kind, 'double');
    assert.equal(rows[0].status, 'owed');
    assert.equal(rows[0].date, SLOT_DATE, 'dated to the lesson, not to today');
    assert.ok(rows[0].booking_id, 'the charge must point at its booking');
  } finally { await stop(); }
});

test('a 135-minute lesson is recordable', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const r = await fetch(`${baseUrl}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(booking({
        durationMin: 135, end: bookableSlot({ minutes: 135 }).end,
      })),
    });
    assert.equal(r.status, 200);

    const rows = charges(dbPath);
    assert.equal(rows[0].kind, 'triple');
    assert.equal(rows[0].amount_agorot, 30000);
  } finally { await stop(); }
});

test('losing the race creates no charge', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const post = email => fetch(`${baseUrl}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(booking({ email })),
    });

    const [a, b] = await Promise.all([post('a@example.com'), post('b@example.com')]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);

    assert.equal(charges(dbPath).length, 1, 'the loser must not be charged');
  } finally { await stop(); }
});

test('the parent sees a due balance for a lesson already given', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    // A lesson in the past: booked, given, unpaid.
    const r = await fetch(`${baseUrl}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(booking()),
    });
    const { portal } = await r.json();
    givenOn(dbPath, portal.code, '2026-01-05');
    const cookie = await familySession(portal.link);

    const res = await fetch(`${baseUrl}/api/portal/${portal.code}?kind=parent`, { headers: { Cookie: cookie } });
    assert.equal(res.status, 200);
    const data = await res.json();

    assert.equal(data.balance.dueAgorot, 21500);
    assert.equal(data.balance.upcomingAgorot, 0);
    assert.equal(data.charges.length, 1);
  } finally { await stop(); }
});

test('a future lesson is upcoming, not due', async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const r = await fetch(`${baseUrl}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(booking()),
    });
    const { portal } = await r.json();
    const cookie = await familySession(portal.link);

    const data = await (await fetch(`${baseUrl}/api/portal/${portal.code}?kind=parent`, { headers: { Cookie: cookie } })).json();
    assert.equal(data.balance.dueAgorot, 0, 'a lesson still to come is not owed today');
    assert.equal(data.balance.upcomingAgorot, 21500);
  } finally { await stop(); }
});

test('the payment endpoints are tutor-only', async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const r = await fetch(`${baseUrl}/api/book`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(booking()),
    });
    const { portal } = await r.json();
    const familyCookie = await familySession(portal.link);

    for (const headers of [{}, { Cookie: familyCookie }]) {
      assert.equal((await fetch(`${baseUrl}/api/payments?student=${portal.code}`, { headers })).status, 401);
      // The widest blast radius on the branch: it aggregates across every
      // family, so one family's session reaching it would leak every other
      // family's totals.
      assert.equal((await fetch(`${baseUrl}/api/payments/all`, { headers })).status, 401);
      assert.equal((await fetch(`${baseUrl}/api/payments/mark`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ ids: [1], status: 'paid' }),
      })).status, 401);
    }
  } finally { await stop(); }
});

test('the tutor marks a charge paid, and can undo it', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const r = await fetch(`${baseUrl}/api/book`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(booking()),
    });
    const { portal } = await r.json();
    givenOn(dbPath, portal.code, '2026-01-05');
    const cookie = await login(baseUrl);

    const listed = await (await fetch(`${baseUrl}/api/payments?student=${portal.code}`, { headers: { Cookie: cookie } })).json();
    assert.equal(listed.charges.length, 1);
    assert.equal(listed.balance.dueAgorot, 21500);

    const id = listed.charges[0].id;
    const mark = (status, details) => fetch(`${baseUrl}/api/payments/mark`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ ids: [id], status, ...details }),
    });

    assert.equal((await mark('paid', { method: 'cash', note: 'Received at the lesson' })).status, 200);
    assert.equal(charges(dbPath)[0].paid_method, 'cash');
    const db = new DatabaseSync(dbPath);
    try {
      const event = db.prepare('SELECT note FROM payment_events WHERE payment_id = ?').get(id);
      assert.equal(event.note, 'Received at the lesson');
    } finally { db.close(); }
    let after = await (await fetch(`${baseUrl}/api/payments?student=${portal.code}`, { headers: { Cookie: cookie } })).json();
    assert.equal(after.balance.dueAgorot, 0);
    assert.equal(after.balance.paidAgorot, 21500);

    // Ticking the wrong row is the common mistake, so it must be reversible.
    const oversized = Array(501).fill(id);
    assert.equal((await mark('owed', { ids: oversized })).status, 400);
    assert.equal((await fetch(`${baseUrl}/api/payments/claim`, {
      method: 'DELETE', headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: baseUrl },
      body: JSON.stringify({ ids: oversized }),
    })).status, 400);
    assert.equal(charges(dbPath)[0].status, 'paid');
    assert.deepEqual(await (await mark('owed', { ids: [id, id] })).json(), { updated: 1 });
    after = await (await fetch(`${baseUrl}/api/payments?student=${portal.code}`, { headers: { Cookie: cookie } })).json();
    assert.equal(after.balance.dueAgorot, 21500);
  } finally { await stop(); }
});

test('a batch containing an unknown id writes nothing', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const r = await fetch(`${baseUrl}/api/book`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(booking()),
    });
    const { portal } = await r.json();
    givenOn(dbPath, portal.code, '2026-01-05');
    const cookie = await login(baseUrl);
    const listed = await (await fetch(`${baseUrl}/api/payments?student=${portal.code}`, { headers: { Cookie: cookie } })).json();

    const res = await fetch(`${baseUrl}/api/payments/mark`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ ids: [listed.charges[0].id, 99999], status: 'paid' }),
    });
    assert.equal(res.status, 400, 'a partially applied batch on money is worse than none');

    const after = await (await fetch(`${baseUrl}/api/payments?student=${portal.code}`, { headers: { Cookie: cookie } })).json();
    assert.equal(after.balance.dueAgorot, 21500, 'nothing may have been written');
  } finally { await stop(); }
});

test('marking one child\'s charge paid does not touch a sibling\'s charge', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    // Same email, different names: one account, two students — the shape
    // the dashboard's picked-across-panels bug needed to prove safe.
    const bookFor = (name, start, end, cookie) => fetch(`${baseUrl}/api/book`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      body: JSON.stringify(booking({ name, email: 'dana@example.com', start, end })),
    });

    const r1 = await bookFor('דנה כהן', SLOT.start, SLOT.end);
    const { portal: portal1 } = await r1.json();
    givenOn(dbPath, portal1.code, '2026-01-05');
    // The second child is booked by the parent, signed in.
    const parent = await familySession(portal1.link);
    const second = bookableSlot({ day: 2, minutes: 90 });
    const r2 = await bookFor('יובל כהן', second.start, second.end, parent);
    const { portal: portal2 } = await r2.json();
    givenOn(dbPath, portal2.code, '2026-01-06');
    assert.notEqual(portal1.code, portal2.code, 'two distinct students');

    const cookie = await login(baseUrl);
    const listed1 = await (await fetch(`${baseUrl}/api/payments?student=${portal1.code}`, { headers: { Cookie: cookie } })).json();

    const res = await fetch(`${baseUrl}/api/payments/mark`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ ids: [listed1.charges[0].id], status: 'paid' }),
    });
    assert.equal(res.status, 200);

    const listed2 = await (await fetch(`${baseUrl}/api/payments?student=${portal2.code}`, { headers: { Cookie: cookie } })).json();
    assert.equal(listed2.charges[0].status, 'owed', 'the sibling charge must be untouched');
  } finally { await stop(); }
});

test('a booking whose duration has no plan is refused before it claims the hour', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    // 60 minutes is not a sold plan (45/90/135). It used to reserve the
    // hour, answer 200 and only console.error the missing price — a free
    // lesson that no screen would ever surface.
    const r = await fetch(`${baseUrl}/api/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(booking({
        durationMin: 60, end: bookableSlot({ minutes: 60 }).end,
      })),
    });
    assert.equal(r.status, 400);

    assert.equal(charges(dbPath).length, 0, 'an unpriceable booking must create no charge');

    const db = new DatabaseSync(dbPath);
    const booked = db.prepare(`SELECT COUNT(*) AS c FROM bookings_v2`).get().c;
    db.close();
    assert.equal(booked, 0, 'the hour must not have been claimed');
  } finally { await stop(); }
});

test('duplicate manual adds return the same charge even after a status change', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const r = await fetch(`${baseUrl}/api/book`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(booking()),
    });
    const { portal } = await r.json();
    const cookie = await login(baseUrl);
    const headers = { 'Content-Type': 'application/json', Cookie: cookie };
    const body = {
      studentCode: portal.code, date: '2027-03-15', kind: 'double', amountAgorot: 21500, paid: true,
      method: 'paybox', paymentNote: 'Confirmed by tutor',
    };
    const add = () => fetch(`${baseUrl}/api/payments`, {
      method: 'POST', headers, body: JSON.stringify(body),
    });
    const [first, second] = await Promise.all([add(), add()]);
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    const results = await Promise.all([first.json(), second.json()]);
    const { id } = results[0];
    assert.equal(results[1].id, id);
    assert.deepEqual(results.map(result => result.reused).sort(), [false, true]);
    assert.equal(charges(dbPath).find(row => row.id === id).paid_method, 'paybox');

    const undo = await fetch(`${baseUrl}/api/payments/mark`, {
      method: 'POST', headers, body: JSON.stringify({ ids: [id], status: 'owed' }),
    });
    assert.equal(undo.status, 200);
    assert.deepEqual(await (await add()).json(), { id, reused: true });
    assert.deepEqual(charges(dbPath).map(row => row.status), ['owed', 'owed']);

    const db = new DatabaseSync(dbPath);
    try {
      db.prepare('UPDATE payments SET manual_added_at = ? WHERE id = ?').run('2000-01-01T00:00:00.000Z', id);
    } finally { db.close(); }
    assert.notEqual((await (await add()).json()).id, id, 'an intentional new charge can be entered after the window');
  } finally { await stop(); }
});

test('voiding a recent manual charge allows a fresh charge for the same booking', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const post = (path, body, headers) => fetch(baseUrl + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
    });
    const { portal } = await (await post('/api/book', booking())).json();
    const [original] = charges(dbPath);
    const headers = { Cookie: await login(baseUrl) };
    const voidCharge = id => post('/api/payments/mark', { ids: [id], status: 'void' }, headers);
    const add = async () => {
      const res = await post('/api/payments', {
        studentCode: portal.code, bookingId: original.booking_id, date: original.date,
        kind: original.kind, amountAgorot: original.amount_agorot,
      }, headers);
      assert.equal(res.status, 200);
      return res.json();
    };

    assert.equal((await voidCharge(original.id)).status, 200);
    const manual = await add();
    assert.equal(manual.reused, false);
    assert.equal((await voidCharge(manual.id)).status, 200);
    const replacement = await add();
    assert.equal(replacement.reused, false);
    assert.notEqual(replacement.id, manual.id);
    assert.deepEqual(await add(), { id: replacement.id, reused: true });
    assert.deepEqual(charges(dbPath).map(row => row.status), ['void', 'void', 'owed']);
  } finally { await stop(); }
});

test('a manual add for a booking with a live charge returns a conflict', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const r = await fetch(`${baseUrl}/api/book`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(booking()),
    });
    const { portal } = await r.json();
    const cookie = await login(baseUrl);
    const [existing] = charges(dbPath);
    const add = await fetch(`${baseUrl}/api/payments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        studentCode: portal.code, bookingId: existing.booking_id,
        date: existing.date, kind: existing.kind, amountAgorot: existing.amount_agorot,
      }),
    });
    assert.equal(add.status, 409);
    assert.equal((await add.json()).error, 'לשיעור הזה כבר רשום חיוב. אפשר לעדכן אותו ברשימת החיובים.');
    assert.equal(charges(dbPath).length, 1);
  } finally { await stop(); }
});

test('mark returns a different code for each confirmation refusal', async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const r = await fetch(`${baseUrl}/api/book`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(booking()),
    });
    const { portal } = await r.json();
    const cookie = await login(baseUrl);
    const headers = { 'Content-Type': 'application/json', Cookie: cookie };
    const post = (path, body) => fetch(`${baseUrl}/api/payments${path}`, {
      method: 'POST', headers, body: JSON.stringify(body),
    });
    const add = async (date) => (await (await post('', {
      studentCode: portal.code, date, amountAgorot: 12000,
    })).json()).id;
    const first = await add('2026-10-01');
    const second = await add('2026-10-02');
    const mark = (id, details = {}) => post('/mark', { ids: [id], status: 'paid', ...details });
    async function refusal(response, status, code) {
      assert.equal(response.status, status);
      const error = await response.json();
      assert.equal(error.code, code);
      assert.ok(error.error);
    }
    await refusal(await mark(99999), 400, 'unknown_charge');
    await refusal(await mark(first, { amountAgorot: 1 }), 400, 'amount_mismatch');
    assert.equal((await mark(first, { reference: 'manual-ref' })).status, 200);
    await refusal(await mark(second, { reference: 'manual-ref' }), 409, 'reference_conflict');
    assert.equal((await mark(second, { status: 'void' })).status, 200);
    await refusal(await mark(second), 409, 'void_charge');
  } finally { await stop(); }
});

test('all payments retains the balance and adds a finance summary for the requested range', async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const cookie = await login(baseUrl);
    const response = await fetch(`${baseUrl}/api/payments/all?from=2026-01-01&to=2026-01-31`, {
      headers: { Cookie: cookie },
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const { balance, finance } = await response.json();
    assert.equal(balance.dueAgorot, 0);
    assert.deepEqual(finance, {
      from: '2026-01-01', to: '2026-01-31',
      collectedByMonth: [], dueAgorot: 0,
      ageing: { days0To30: 0, days31To60: 0, daysOver60: 0 }, pendingClaims: 0, exceptions: [],
    });
  } finally { await stop(); }
});
