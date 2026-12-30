/**
 * Payments (spec "Payments"): the family pays in PayBox, Bit or cash and says how with "שילמתי"; the tutor confirms it
 * or says it never arrived, and can record a payment without a claim. Amounts are agorot. No receipts. Every status change is
 * guarded by the status it expects, so a double tap or a stale tab changes nothing the second time.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { PayMethod } from '../shared/pay-methods.ts';
import { israelDay } from '../shared/dates.ts';
import { isPayer, type Tutor } from './accounts.ts';
import { tutorStudents } from './views/students.ts';

export type FamilyChargeState = 'later' | 'owed' | 'claimed' | 'paid';
export interface FamilyCharge {
  chargeId: number; bookingId: number; start: string; minutes: number; amountAgorot: number; state: FamilyChargeState; declined: boolean;
  /** Set once paid. Null: a payment recorded before dates or methods were kept. */
  paidOn: string | null; method: PayMethod | null;
}

type ChargeRow = {
  id: number; booking_id: number; student_id: number; amount_agorot: number; status: 'owed' | 'claimed' | 'paid' | 'cancelled';
  claimed_at: string | null; declined_at: string | null; paid_at: string | null; method: PayMethod | null; start: string; minutes: number; tutor_id: number; booking_status: string;
};
const CHARGE = `SELECT c.id, c.booking_id, c.student_id, c.amount_agorot, c.status, c.claimed_at, c.declined_at, c.paid_at, c.method,
  b.start, b.minutes, b.tutor_id, b.status AS booking_status FROM charges c JOIN bookings b ON b.id = c.booking_id`;
const live = (r: ChargeRow) => r.status !== 'cancelled' && r.booking_status !== 'cancelled';
/** The day the family said it paid; for a payment without a claim, the day the tutor recorded it. */
const paidOn = (r: { claimed_at: string | null; paid_at: string | null }) => r.claimed_at ?? r.paid_at;
const started = (r: { start: string }, now: Date) => r.start <= now.toISOString();

/** Newest lesson first, cancelled ones left out. 'later' is owed for a lesson that has not started (ruling R9). */
export function familyCharges(db: DatabaseSync, studentId: number, now: Date): { items: FamilyCharge[]; dueAgorot: number } {
  const rows = (db.prepare(`${CHARGE} WHERE c.student_id = ? ORDER BY b.start DESC, c.id DESC`).all(studentId) as ChargeRow[]).filter(live);
  const items = rows.map(r => ({
    chargeId: Number(r.id), bookingId: Number(r.booking_id), start: r.start, minutes: Number(r.minutes), amountAgorot: Number(r.amount_agorot),
    state: (r.status === 'owed' && !started(r, now) ? 'later' : r.status) as FamilyChargeState,
    declined: r.status === 'owed' && r.declined_at !== null,
    paidOn: r.status === 'paid' ? paidOn(r) : null, method: r.status === 'paid' ? r.method : null,
  }));
  return { items, dueAgorot: items.filter(i => i.state === 'owed').reduce((sum, i) => sum + i.amountAgorot, 0) };
}

export type ClaimResult = 'claimed' | 'not-found' | 'not-payer' | 'not-owed' | 'not-started';

export function claimCharge(db: DatabaseSync, family: { studentId: number; email: string }, chargeId: number, now: Date, method: PayMethod | null = null): ClaimResult {
  const r = db.prepare(`${CHARGE} WHERE c.id = ?`).get(chargeId) as ChargeRow | undefined;
  if (!r || Number(r.student_id) !== family.studentId || !live(r)) return 'not-found';
  if (!isPayer(db, family.studentId, family.email)) return 'not-payer';
  if (r.status !== 'owed') return 'not-owed';
  if (!started(r, now)) return 'not-started';
  const at = now.toISOString();
  const done = db.prepare("UPDATE charges SET status = 'claimed', claimed_at = ?, declined_at = NULL, method = ?, updated_at = ? WHERE id = ? AND status = 'owed'")
    .run(at, method, at, chargeId);
  return Number(done.changes) === 1 ? 'claimed' : 'not-owed';
}

export type SettleResult = 'paid' | 'not-received' | 'reopened' | 'not-found' | 'forbidden' | 'not-claimed' | 'not-owed' | 'not-paid';

/**
 * The booking's tutor or the owner (ruling R11). 'paid' from a claim, or from an owed, started lesson. A claim keeps the
 * method the family gave; `method` fills one nobody gave.
 */
/** 'reopen' undoes a wrong "paid": back to claimed if the family had claimed it, else owed. */
export function settleCharge(db: DatabaseSync, tutor: Tutor, chargeId: number, outcome: 'paid' | 'not-received' | 'reopen', now: Date, method: PayMethod | null = null): SettleResult {
  const r = db.prepare(`${CHARGE} WHERE c.id = ?`).get(chargeId) as ChargeRow | undefined;
  if (!r) return 'not-found';
  if (tutor.role !== 'owner' && Number(r.tutor_id) !== tutor.id) return 'forbidden';
  const at = now.toISOString();
  if (outcome === 'paid') {
    const from = r.status === 'claimed' ? 'claimed' : r.status === 'owed' && live(r) && started(r, now) ? 'owed' : null;
    if (!from) return 'not-owed';
    const done = db.prepare("UPDATE charges SET status = 'paid', paid_at = ?, settled_by_tutor_id = ?, method = COALESCE(method, ?), updated_at = ? WHERE id = ? AND status = ?")
      .run(at, tutor.id, method, at, chargeId, from);
    return Number(done.changes) === 1 ? 'paid' : 'not-owed';
  }
  if (outcome === 'reopen') {
    if (r.status !== 'paid') return 'not-paid';
    const done = db.prepare(`UPDATE charges SET status = CASE WHEN claimed_at IS NOT NULL THEN 'claimed' ELSE 'owed' END,
      method = CASE WHEN claimed_at IS NOT NULL THEN method END, paid_at = NULL, settled_by_tutor_id = NULL, updated_at = ? WHERE id = ? AND status = 'paid'`).run(at, chargeId);
    return Number(done.changes) === 1 ? 'reopened' : 'not-paid';
  }
  if (r.status !== 'claimed') return 'not-claimed';
  const done = db.prepare("UPDATE charges SET status = 'owed', claimed_at = NULL, method = NULL, declined_at = ?, updated_at = ? WHERE id = ? AND status = 'claimed'")
    .run(at, at, chargeId);
  return Number(done.changes) === 1 ? 'not-received' : 'not-claimed';
}

export interface TutorChargeRow {
  chargeId: number; bookingId: number; studentId: number; studentName: string; start: string; amountAgorot: number; claimedAt: string | null; method: PayMethod | null;
}
export interface TutorPayments {
  claimed: TutorChargeRow[]; unpaid: TutorChargeRow[];
  balances: { studentId: number; studentName: string; owedAgorot: number; claimedAgorot: number }[];
}

/** claimed: oldest claim first. unpaid: owed and started, oldest lesson first. balances: non-zero, largest total first. */
export function tutorPayments(db: DatabaseSync, tutor: Tutor, now: Date): TutorPayments {
  const mine = tutor.role === 'owner' ? '' : 'AND b.tutor_id = ?';
  const rows = (db.prepare(`SELECT c.id, c.booking_id, c.student_id, c.amount_agorot, c.status, c.claimed_at, c.declined_at, c.paid_at, c.method,
      b.start, b.minutes, b.tutor_id, b.status AS booking_status, s.first_name || ' ' || s.last_name AS student_name
    FROM charges c JOIN bookings b ON b.id = c.booking_id JOIN students s ON s.id = c.student_id
    WHERE c.status IN ('owed', 'claimed') ${mine} ORDER BY b.start, c.id`)
    .all(...(tutor.role === 'owner' ? [] : [tutor.id])) as (ChargeRow & { student_name: string })[]).filter(live);
  const view = (r: ChargeRow & { student_name: string }): TutorChargeRow => ({
    chargeId: Number(r.id), bookingId: Number(r.booking_id), studentId: Number(r.student_id), studentName: r.student_name,
    start: r.start, amountAgorot: Number(r.amount_agorot), claimedAt: r.claimed_at, method: r.method,
  });
  const claimed = rows.filter(r => r.status === 'claimed')
    .sort((a, b) => (a.claimed_at ?? '').localeCompare(b.claimed_at ?? '') || a.id - b.id).map(view);
  const unpaid = rows.filter(r => r.status === 'owed' && started(r, now)).map(view);
  const totals = new Map<number, TutorPayments['balances'][number]>();
  for (const r of rows) {
    if (r.status === 'owed' && !started(r, now)) continue;
    const id = Number(r.student_id);
    const b = totals.get(id) ?? { studentId: id, studentName: r.student_name, owedAgorot: 0, claimedAgorot: 0 };
    if (r.status === 'owed') b.owedAgorot += Number(r.amount_agorot);
    else b.claimedAgorot += Number(r.amount_agorot);
    totals.set(id, b);
  }
  const balances = [...totals.values()].filter(b => b.owedAgorot + b.claimedAgorot > 0)
    .sort((a, b) => b.owedAgorot + b.claimedAgorot - (a.owedAgorot + a.claimedAgorot) || a.studentId - b.studentId);
  return { claimed, unpaid, balances };
}

export interface IncomePayment {
  chargeId: number; lessonStart: string; amountAgorot: number; paidOn: string | null; method: PayMethod | null; lessonCancelled: boolean;
}
export interface IncomeStudent {
  studentId: number; studentName: string; totalAgorot: number; payments: IncomePayment[];
  /** Open today, whatever the period. */
  owedAgorot: number; claimedAgorot: number; everPaid: boolean;
}
export interface TutorIncome { totalAgorot: number; months: string[]; students: IncomeStudent[] }

/**
 * Money received: every student the tutor sees, with the confirmed payments of one Israel month ('YYYY-MM') or of all
 * time (null), newest first. Only 'paid' counts. The owner sees every tutor's lessons, a tutor their own. A payment for a
 * lesson cancelled afterwards stays, marked: the refund is made by hand and the site does not know of it.
 */
export function tutorIncome(db: DatabaseSync, tutor: Tutor, month: string | null, now: Date): TutorIncome {
  const rows = db.prepare(`${CHARGE} WHERE c.status = 'paid' ${tutor.role === 'owner' ? '' : 'AND b.tutor_id = ?'}
    ORDER BY COALESCE(c.claimed_at, c.paid_at) DESC, c.id DESC`).all(...(tutor.role === 'owner' ? [] : [tutor.id])) as ChargeRow[];
  const monthOf = (r: ChargeRow) => israelDay(paidOn(r) ?? '').slice(0, 7);
  const months = [...new Set(rows.map(monthOf))].filter(m => m !== '').sort().reverse();
  const open = new Map(tutorPayments(db, tutor, now).balances.map(b => [b.studentId, b]));
  const students = tutorStudents(db, tutor, '', now).map(({ id, name }) => {
    const paid = rows.filter(r => Number(r.student_id) === id);
    const payments = paid.filter(r => month === null || monthOf(r) === month).map(r => ({
      chargeId: Number(r.id), lessonStart: r.start, amountAgorot: Number(r.amount_agorot), paidOn: paidOn(r), method: r.method,
      lessonCancelled: r.booking_status === 'cancelled',
    }));
    return {
      studentId: id, studentName: name, totalAgorot: payments.reduce((n, p) => n + p.amountAgorot, 0), payments,
      owedAgorot: open.get(id)?.owedAgorot ?? 0, claimedAgorot: open.get(id)?.claimedAgorot ?? 0, everPaid: paid.length > 0,
    };
  });
  return { totalAgorot: students.reduce((n, s) => n + s.totalAgorot, 0), months, students };
}

/** The bookings among these whose charge waits for the tutor's confirmation. */
export function claimsWaiting(db: DatabaseSync, bookingIds: number[]): Set<number> {
  const ids = bookingIds.filter(Number.isInteger);
  if (!ids.length) return new Set();
  const rows = db.prepare(`SELECT booking_id FROM charges WHERE status = 'claimed' AND booking_id IN (${ids.map(() => '?').join(', ')})`)
    .all(...ids) as { booking_id: number }[];
  return new Set(rows.map(r => Number(r.booking_id)));
}

export function claimCountFor(db: DatabaseSync, studentId: number): number {
  return Number((db.prepare("SELECT COUNT(*) AS n FROM charges WHERE student_id = ? AND status = 'claimed'").get(studentId) as { n: number }).n);
}
