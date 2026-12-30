// Payments: the family taps "שילמתי", the tutor confirms or says it never arrived, and both see what is open.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addStudentEmail } from '../../../../frontend/lib/server/accounts.ts';
import {
  claimCharge, claimCountFor, claimsWaiting, familyCharges, settleCharge, tutorIncome, tutorPayments,
} from '../../../../frontend/lib/server/payments.ts';
import { addBooking, addStudent, DAY, HOUR, iso, loopDb, now } from '../tutor/loop-fixture.mjs';

function addCharge(db, { studentId, tutorId, startMs = -HOUR, amount = 21500, status = 'owed' }) {
  const bookingId = addBooking(db, { studentId, tutorId, startMs, status: status === 'cancelled' ? 'cancelled' : 'booked' });
  const chargeId = Number(db.prepare('INSERT INTO charges (booking_id, student_id, amount_agorot, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(bookingId, studentId, amount, status, iso(0), iso(0)).lastInsertRowid);
  return { bookingId, chargeId };
}
const row = (db, id) => db.prepare('SELECT * FROM charges WHERE id = ?').get(id);
const payerOf = (db, studentId) => db.prepare('SELECT email FROM student_emails WHERE student_id = ? AND is_payer = 1').get(studentId).email;
const family = s => ({ studentId: s.studentId, email: payerOf(s.db, s.studentId) });

test('a payer claims a started lesson\'s charge once', () => {
  const s = loopDb();
  const { chargeId } = addCharge(s.db, s);
  assert.equal(claimCharge(s.db, family(s), chargeId, now), 'claimed');
  const r = row(s.db, chargeId);
  assert.equal(r.status, 'claimed');
  assert.equal(r.claimed_at, now.toISOString());
  assert.equal(r.updated_at, now.toISOString());
  assert.equal(claimCharge(s.db, family(s), chargeId, now), 'not-owed');
});

test('only the payer claims', () => {
  const s = loopDb();
  addStudentEmail(s.db, s.studentId, 'kid@example.com', iso(0));
  const { chargeId } = addCharge(s.db, s);
  const before = row(s.db, chargeId);
  assert.equal(claimCharge(s.db, { studentId: s.studentId, email: 'kid@example.com' }, chargeId, now), 'not-payer');
  assert.deepEqual(row(s.db, chargeId), before);
});

test('a future lesson cannot be claimed yet', () => {
  const s = loopDb();
  const { chargeId } = addCharge(s.db, { ...s, startMs: DAY });
  assert.equal(claimCharge(s.db, family(s), chargeId, now), 'not-started');
  assert.equal(row(s.db, chargeId).status, 'owed');
  assert.equal(familyCharges(s.db, s.studentId, now).items[0].state, 'later');
});

test('another student\'s charge is not found', () => {
  const s = loopDb();
  const otherStudent = addStudent(s.db, s.master, { tutorId: s.tutorId });
  const { chargeId } = addCharge(s.db, { studentId: otherStudent, tutorId: s.tutorId });
  assert.equal(claimCharge(s.db, family(s), chargeId, now), 'not-found');
  assert.equal(claimCharge(s.db, family(s), 9999, now), 'not-found');
  const cancelled = addCharge(s.db, { ...s, status: 'cancelled' });
  assert.equal(claimCharge(s.db, family(s), cancelled.chargeId, now), 'not-found');
});

test('a charge is settled once, by its tutor or the owner', () => {
  const s = loopDb();
  const { chargeId } = addCharge(s.db, s);
  claimCharge(s.db, family(s), chargeId, now);
  assert.equal(settleCharge(s.db, s.other, chargeId, 'paid', now), 'forbidden');
  assert.equal(row(s.db, chargeId).status, 'claimed');
  assert.equal(settleCharge(s.db, s.tutor, chargeId, 'paid', now), 'paid');
  const r = row(s.db, chargeId);
  assert.equal(r.status, 'paid');
  assert.equal(r.paid_at, now.toISOString());
  assert.equal(r.settled_by_tutor_id, s.tutorId);
  assert.equal(settleCharge(s.db, s.tutor, chargeId, 'paid', now), 'not-owed');
  const second = addCharge(s.db, { studentId: s.studentId, tutorId: s.otherId });
  claimCharge(s.db, family(s), second.chargeId, now);
  assert.equal(settleCharge(s.db, s.owner, second.chargeId, 'paid', now), 'paid');
  assert.equal(row(s.db, second.chargeId).settled_by_tutor_id, s.ownerId);
  assert.equal(settleCharge(s.db, s.tutor, 9999, 'paid', now), 'not-found');
});

test('not received sends the claim back', () => {
  const s = loopDb();
  const { chargeId } = addCharge(s.db, s);
  claimCharge(s.db, family(s), chargeId, now);
  assert.equal(settleCharge(s.db, s.tutor, chargeId, 'not-received', now), 'not-received');
  const r = row(s.db, chargeId);
  assert.equal(r.status, 'owed');
  assert.equal(r.claimed_at, null);
  assert.equal(r.declined_at, now.toISOString());
  assert.equal(familyCharges(s.db, s.studentId, now).items[0].declined, true);
  assert.equal(claimCharge(s.db, family(s), chargeId, now), 'claimed');
  assert.equal(row(s.db, chargeId).declined_at, null);
  assert.equal(familyCharges(s.db, s.studentId, now).items[0].declined, false);
  settleCharge(s.db, s.tutor, chargeId, 'not-received', now);
  assert.equal(settleCharge(s.db, s.tutor, chargeId, 'not-received', now), 'not-claimed');
});

test('cash can be recorded without a claim', () => {
  const s = loopDb();
  const { chargeId } = addCharge(s.db, s);
  assert.equal(settleCharge(s.db, s.tutor, chargeId, 'paid', now), 'paid');
  const future = addCharge(s.db, { ...s, startMs: DAY });
  assert.equal(settleCharge(s.db, s.tutor, future.chargeId, 'paid', now), 'not-owed');
});

test('the family sees each charge and what is due', () => {
  const s = loopDb();
  const later = addCharge(s.db, { ...s, startMs: DAY, amount: 12000 });
  const owed = addCharge(s.db, { ...s, startMs: -DAY, amount: 21500 });
  const claimed = addCharge(s.db, { ...s, startMs: -2 * DAY, amount: 30000, status: 'claimed' });
  const paid = addCharge(s.db, { ...s, startMs: -3 * DAY, amount: 12000, status: 'paid' });
  addCharge(s.db, { ...s, startMs: -4 * DAY, status: 'cancelled' });
  const { items, dueAgorot } = familyCharges(s.db, s.studentId, now);
  assert.deepEqual(items.map(i => [i.chargeId, i.state]), [
    [later.chargeId, 'later'], [owed.chargeId, 'owed'], [claimed.chargeId, 'claimed'], [paid.chargeId, 'paid'],
  ]);
  assert.equal(dueAgorot, 21500);
  assert.equal(items[1].bookingId, owed.bookingId);
  assert.equal(items[1].minutes, 90);
  assert.equal(items[1].amountAgorot, 21500);
  assert.equal(items[1].start, iso(-DAY));
});

test('the tutor sees claims, unpaid charges and balances', () => {
  const s = loopDb();
  const second = addStudent(s.db, s.master, { tutorId: s.tutorId, firstName: 'Dana', lastName: 'Levi' });
  const a = addCharge(s.db, { ...s, startMs: -2 * DAY });
  const b = addCharge(s.db, { ...s, startMs: -DAY, amount: 12000 });
  const c = addCharge(s.db, { studentId: second, tutorId: s.tutorId, startMs: -3 * DAY, amount: 30000 });
  addCharge(s.db, { ...s, startMs: DAY });
  const othersLesson = addCharge(s.db, { studentId: s.studentId, tutorId: s.otherId, startMs: -HOUR, amount: 12000 });
  const paidStudent = addStudent(s.db, s.master, { tutorId: s.tutorId, firstName: 'Paid', lastName: 'Up' });
  addCharge(s.db, { studentId: paidStudent, tutorId: s.tutorId, status: 'paid' });
  claimCharge(s.db, family(s), b.chargeId, new Date(now.getTime() - 10 * 60_000));
  claimCharge(s.db, family(s), a.chargeId, now);

  const mine = tutorPayments(s.db, s.tutor, now);
  assert.deepEqual(mine.claimed.map(r => r.chargeId), [b.chargeId, a.chargeId]);
  assert.equal(mine.claimed[0].studentName, 'Test Student');
  assert.ok(mine.claimed[0].claimedAt);
  assert.deepEqual(mine.unpaid.map(r => r.chargeId), [c.chargeId]);
  assert.deepEqual(mine.balances, [
    { studentId: s.studentId, studentName: 'Test Student', owedAgorot: 0, claimedAgorot: 33500 },
    { studentId: second, studentName: 'Dana Levi', owedAgorot: 30000, claimedAgorot: 0 },
  ]);

  const all = tutorPayments(s.db, s.owner, now);
  assert.deepEqual(all.unpaid.map(r => r.chargeId), [c.chargeId, othersLesson.chargeId]);
  assert.equal(all.balances.find(x => x.studentId === s.studentId).owedAgorot, 12000);
  assert.ok(!all.balances.some(x => x.studentId === paidStudent));
});

test('labels show only while a claim waits', () => {
  const s = loopDb();
  const a = addCharge(s.db, s);
  const b = addCharge(s.db, { ...s, startMs: -DAY });
  claimCharge(s.db, family(s), a.chargeId, now);
  assert.deepEqual([...claimsWaiting(s.db, [a.bookingId, b.bookingId])], [a.bookingId]);
  assert.deepEqual([...claimsWaiting(s.db, [])], []);
  assert.equal(claimCountFor(s.db, s.studentId), 1);
});

test('migration 11 adds the columns', () => {
  const s = loopDb();
  const names = s.db.prepare('PRAGMA table_info(charges)').all().map(c => c.name);
  for (const c of ['claimed_at', 'declined_at', 'paid_at', 'settled_by_tutor_id']) assert.ok(names.includes(c), c);
});

test('a wrong "paid" is undone: back to claimed or owed, once, by its tutor or the owner', () => {
  const s = loopDb();
  const { chargeId: owed } = addCharge(s.db, { studentId: s.studentId, tutorId: s.tutorId });
  assert.equal(settleCharge(s.db, s.tutor, owed, 'paid', now), 'paid');
  assert.equal(settleCharge(s.db, s.other, owed, 'reopen', now), 'forbidden');
  assert.equal(settleCharge(s.db, s.tutor, owed, 'reopen', now), 'reopened');
  const r = row(s.db, owed);
  assert.deepEqual([r.status, r.paid_at, r.settled_by_tutor_id], ['owed', null, null]);
  assert.equal(settleCharge(s.db, s.tutor, owed, 'reopen', now), 'not-paid');
  const { chargeId: claimed } = addCharge(s.db, { studentId: s.studentId, tutorId: s.tutorId });
  assert.equal(claimCharge(s.db, family(s), claimed, now), 'claimed');
  assert.equal(settleCharge(s.db, s.tutor, claimed, 'paid', now), 'paid');
  assert.equal(settleCharge(s.db, s.owner, claimed, 'reopen', now), 'reopened');
  assert.equal(row(s.db, claimed).status, 'claimed');
});

test('the payment method travels from the claim to the history, and goes when the claim does', () => {
  const s = loopDb();
  const { chargeId } = addCharge(s.db, s);
  assert.equal(claimCharge(s.db, family(s), chargeId, now, 'bit'), 'claimed');
  assert.equal(row(s.db, chargeId).status, 'claimed', 'choosing a method never marks a lesson paid');
  assert.equal(tutorPayments(s.db, s.tutor, now).claimed[0].method, 'bit');
  settleCharge(s.db, s.tutor, chargeId, 'not-received', now);
  assert.equal(row(s.db, chargeId).method, null);
  claimCharge(s.db, family(s), chargeId, now, 'cash');
  // Confirming keeps what the family said, whatever the form carries.
  settleCharge(s.db, s.tutor, chargeId, 'paid', now, 'paybox');
  assert.equal(row(s.db, chargeId).method, 'cash');
  settleCharge(s.db, s.tutor, chargeId, 'reopen', now);
  assert.equal(row(s.db, chargeId).method, 'cash');
  const direct = addCharge(s.db, s);
  settleCharge(s.db, s.tutor, direct.chargeId, 'paid', now, 'cash');
  assert.equal(row(s.db, direct.chargeId).method, 'cash');
  settleCharge(s.db, s.tutor, direct.chargeId, 'reopen', now);
  assert.equal(row(s.db, direct.chargeId).method, null);
  assert.throws(() => s.db.prepare("UPDATE charges SET method = 'cheque' WHERE id = ?").run(chargeId), /CHECK/);
});

test('the family sees when and how each paid lesson was paid, and nothing invented for old ones', () => {
  const s = loopDb();
  const a = addCharge(s.db, { ...s, startMs: -2 * DAY });
  claimCharge(s.db, family(s), a.chargeId, new Date(now.getTime() - DAY), 'bit');
  settleCharge(s.db, s.tutor, a.chargeId, 'paid', now);
  addCharge(s.db, { ...s, startMs: -3 * DAY, status: 'paid' });
  const [first, old] = familyCharges(s.db, s.studentId, now).items;
  assert.deepEqual([first.paidOn, first.method], [iso(-DAY), 'bit'], 'the day the family paid, not the day it was confirmed');
  assert.deepEqual([old.paidOn, old.method], [null, null]);
});

test('income counts each confirmed payment once, per student and in total, for the same period', () => {
  const s = loopDb();
  const never = addStudent(s.db, s.master, { tutorId: s.tutorId, firstName: 'Never', lastName: 'Paid' });
  const pay = (opts, at, method) => {
    const c = addCharge(s.db, { ...s, ...opts });
    settleCharge(s.db, s.owner, c.chargeId, 'paid', new Date(at), method);
    return c.chargeId;
  };
  // now is 2026-12-20. The second is November in UTC and December in Israel.
  const nov = pay({ startMs: -40 * DAY, amount: 12000 }, '2026-11-15T10:00:00.000Z', 'cash');
  const edge = pay({ startMs: -30 * DAY, amount: 21500 }, '2026-11-30T22:30:00.000Z', 'bit');
  const others = pay({ tutorId: s.otherId, startMs: -DAY, amount: 30000 }, '2026-12-19T10:00:00.000Z', 'paybox');
  addCharge(s.db, { ...s, startMs: -2 * DAY, amount: 99900 });
  addCharge(s.db, { ...s, startMs: -3 * DAY, amount: 88800, status: 'claimed' });

  const all = tutorIncome(s.db, s.tutor, null, now);
  assert.equal(all.totalAgorot, 33500, 'not the other tutor\'s, the owed or the claimed');
  assert.deepEqual(all.months, ['2026-12', '2026-11']);
  const mine = all.students.find(x => x.studentId === s.studentId);
  assert.deepEqual(mine.payments.map(p => [p.chargeId, p.method]), [[edge, 'bit'], [nov, 'cash']]);
  assert.equal(mine.totalAgorot, 33500);
  assert.deepEqual([mine.owedAgorot, mine.claimedAgorot, mine.everPaid], [99900, 88800, true]);
  const empty = all.students.find(x => x.studentId === never);
  assert.deepEqual([empty.totalAgorot, empty.payments, empty.owedAgorot, empty.everPaid], [0, [], 0, false]);

  const dec = tutorIncome(s.db, s.tutor, '2026-12', now);
  assert.equal(dec.totalAgorot, 21500);
  assert.equal(dec.students.find(x => x.studentId === s.studentId).totalAgorot, 21500);
  assert.equal(dec.students.reduce((n, x) => n + x.totalAgorot, 0), dec.totalAgorot);
  assert.deepEqual(dec.months, all.months);
  assert.equal(tutorIncome(s.db, s.owner, null, now).totalAgorot, 63500);
  assert.ok(tutorIncome(s.db, s.owner, null, now).students.flatMap(x => x.payments).some(p => p.chargeId === others));
});
