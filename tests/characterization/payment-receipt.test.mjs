// tests/characterization/payment-receipt.test.mjs
//
// The payment confirmation ("אישור תשלום") for one paid charge. It is an
// internal record, not a tax invoice. What these pin: only the payer of
// record reads it, every other visitor gets the same 404 a missing charge
// gets, and the portal payload that feeds the payments section carries the
// paid date but never the claim note or the processor reference.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { startServer, familySession, login } from './harness.mjs';

const book = (baseUrl, over = {}) => fetch(`${baseUrl}/api/book`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    name: 'דנה כהן', subject: 'מתמטיקה', level: 'כיתה י',
    phone: '0501234567', email: 'dana@example.com', durationMin: 90,
    start: '2027-03-15T10:00:00+02:00', end: '2027-03-15T11:30:00+02:00',
    ...over,
  }),
}).then(r => r.json());

const get = (baseUrl, path, cookie) => fetch(`${baseUrl}${path}`, { headers: cookie ? { Cookie: cookie } : {}, redirect: 'manual' });

const portalCharges = async (baseUrl, code, cookie) => {
  const data = await (await get(baseUrl, `/api/portal/${code}?kind=parent`, cookie)).json();
  return data.charges;
};

const tutorMark = (baseUrl, cookie, id, status) => fetch(`${baseUrl}/api/payments/mark`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
  body: JSON.stringify({ ids: [id], status }),
});

test('the payer of record reads a confirmation for a paid charge; an unpaid one is a 404', async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const { portal } = await book(baseUrl);
    const cookie = await familySession(portal.link);
    const [charge] = await portalCharges(baseUrl, portal.code, cookie);

    assert.equal((await get(baseUrl, `/app/receipt/${charge.id}`, cookie)).status, 404, 'an owed charge has no confirmation');

    const tutor = await login(baseUrl);
    assert.equal((await tutorMark(baseUrl, tutor, charge.id, 'paid')).status, 200);

    const r = await get(baseUrl, `/app/receipt/${charge.id}`, cookie);
    assert.equal(r.status, 200);
    const policy = r.headers.get('cache-control')?.split(/,\s*/) ?? [];
    assert.ok(policy.includes('private') && policy.includes('no-store'));
    const html = await r.text();
    assert.match(html, new RegExp(`MB-${String(charge.id).padStart(6, '0')}`), 'the confirmation number');
    assert.match(html, /₪215/, 'the amount, from agorot');
    assert.match(html, /דנה כהן/, 'the student name');
    assert.match(html, /כפול/, 'the lesson kind');
    assert.match(html, /90 דקות/, 'the lesson duration');
    assert.match(html, /אינו חשבונית מס/, 'says plainly it is not a tax invoice');
    assert.match(html, /אסמכתא על התשלום לפי דין תינתן לבקשתכם/, 'points to the terms-page commitment, not a tax-invoice promise');
  } finally { await stop(); }
});

test('a void charge has no confirmation', async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const { portal } = await book(baseUrl);
    const cookie = await familySession(portal.link);
    const [charge] = await portalCharges(baseUrl, portal.code, cookie);

    const tutor = await login(baseUrl);
    assert.equal((await tutorMark(baseUrl, tutor, charge.id, 'void')).status, 200);
    assert.equal((await get(baseUrl, `/app/receipt/${charge.id}`, cookie)).status, 404);
  } finally { await stop(); }
});

test('another family gets the same 404 as a missing charge', async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const mine = await book(baseUrl);
    const myCookie = await familySession(mine.portal.link);
    const [charge] = await portalCharges(baseUrl, mine.portal.code, myCookie);
    const tutor = await login(baseUrl);
    assert.equal((await tutorMark(baseUrl, tutor, charge.id, 'paid')).status, 200);

    const theirs = await book(baseUrl, {
      name: 'רון אברהם', email: 'ron@example.com',
      start: '2027-03-16T10:00:00+02:00', end: '2027-03-16T11:30:00+02:00',
    });
    const theirCookie = await familySession(theirs.portal.link);

    const other = await get(baseUrl, `/app/receipt/${charge.id}`, theirCookie);
    const missing = await get(baseUrl, '/app/receipt/999999', theirCookie);
    assert.equal(other.status, 404);
    assert.equal(missing.status, 404);
    assert.equal(await get(baseUrl, `/app/receipt/${charge.id}`).then(r => r.status), 404, 'no session at all');
  } finally { await stop(); }
});

test('a child in a family account gets no confirmation; the parent still does', async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const first = await book(baseUrl, { name: 'יובל כהן', email: 'orit@example.com' });
    const parent = await familySession(first.portal.link);
    const code = first.portal.code;
    const [charge] = await portalCharges(baseUrl, code, parent);
    const tutor = await login(baseUrl);
    assert.equal((await tutorMark(baseUrl, tutor, charge.id, 'paid')).status, 200);

    const link = await (await fetch(`${baseUrl}/api/student-link`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: parent }, body: JSON.stringify({ code }),
    })).json();
    const child = await familySession(link.link);

    assert.equal((await get(baseUrl, `/app/receipt/${charge.id}`, child)).status, 404);
    assert.equal((await get(baseUrl, `/app/receipt/${charge.id}`, parent)).status, 200);
  } finally { await stop(); }
});

test('a self-paying adult reads their own confirmation', async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const { portal } = await book(baseUrl, { isSelf: true });
    const cookie = await familySession(portal.link);
    const [charge] = await portalCharges(baseUrl, portal.code, cookie);
    const tutor = await login(baseUrl);
    assert.equal((await tutorMark(baseUrl, tutor, charge.id, 'paid')).status, 200);

    assert.equal((await get(baseUrl, `/app/receipt/${charge.id}`, cookie)).status, 200);
  } finally { await stop(); }
});

test('a non-numeric id is a 404, not a crash', async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const { portal } = await book(baseUrl);
    const cookie = await familySession(portal.link);
    assert.equal((await get(baseUrl, '/app/receipt/abc', cookie)).status, 404);
  } finally { await stop(); }
});

test('the portal payload carries the paid date, never the claim note or the processor reference', async () => {
  const { baseUrl, dbPath, stop } = await startServer();
  try {
    const { portal } = await book(baseUrl);
    const cookie = await familySession(portal.link);
    const [owed] = await portalCharges(baseUrl, portal.code, cookie);

    const claimed = await fetch(`${baseUrl}/api/payments/claim`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ id: owed.id, note: 'העברה מחשבון המשפחה' }),
    });
    assert.equal(claimed.status, 200);
    const pending = (await portalCharges(baseUrl, portal.code, cookie))[0];
    assert.ok('paid_at' in pending, 'the key is present in the portal shape');
    assert.equal(pending.paid_at, null, 'not paid yet');
    assert.ok(!('claim_note' in pending), 'claim_note is never sent to the portal');
    assert.ok(!JSON.stringify(pending).includes('העברה מחשבון המשפחה'));

    const tutor = await login(baseUrl);
    assert.equal((await tutorMark(baseUrl, tutor, owed.id, 'paid')).status, 200);
    const db = new DatabaseSync(dbPath);
    db.prepare(`UPDATE payments SET paid_reference = ? WHERE id = ?`).run('PROC-REF-SECRET', owed.id);
    db.close();

    const paid = (await portalCharges(baseUrl, portal.code, cookie))[0];
    assert.match(paid.paid_at, /^\d{4}-\d{2}-\d{2}T/, 'the paid instant rides the portal');
    assert.ok(!('paid_reference' in paid), 'paid_reference is never sent to the portal');
    assert.ok(!JSON.stringify(paid).includes('PROC-REF-SECRET'));
  } finally { await stop(); }
});
