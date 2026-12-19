import { BOOKING_ASSIGNED_TEACHER } from './booking-scope.ts';
/**
 * Payments, replacing the hand-maintained Markdown table that the old
 * pricing module (since deleted) parsed.
 *
 * That lookup matched a Hebrew display name against a Latin one and returned
 * null every time, so the parent portal's Payments section never rendered in
 * production. Rows keyed on account_id cannot fail that way.
 *
 * Amounts are INTEGER agorot. Currency is never a float: 100 * 0.01 summed
 * a hundred times is not 100 in binary floating point, and a balance a
 * parent reads must be exact.
 */
import { handle, inTransaction } from './db.ts';
import { israelDay, israelToday } from '../../../frontend/lib/shared/dates.ts';
import { confirmPayment, type ConfirmInput, type PaymentMethod } from './payments/confirmation.ts';

export type PaymentRow = {
  id: number; account_id: number; student_id: number; booking_id: number | null;
  date: string; kind: string; amount_agorot: number; status: string; note: string | null;
  claimed_at: string | null; claim_note: string | null;
  paid_source: string | null; paid_reference: string | null;
};

type LedgerPaymentRow = PaymentRow & { paid_at: string | null; paid_method: PaymentMethod | null };

export function addPayment(p: {
  accountId: number; studentId: number; bookingId?: number | null;
  date: string; kind: 'single' | 'double' | 'triple'; amountAgorot: number;
  status: 'owed' | 'paid' | 'void'; note?: string | null;
}, manualAdd?: { at: string; status: 'owed' | 'paid' }): number {
  // Amounts are agorot and must arrive as integers. Rounding a non-integer
  // here would silently paper over the exact bug this invariant exists to
  // catch: a caller that passed shekels, or botched a shekels-to-agorot
  // conversion. A wrong balance a parent reads is worse than a thrown error
  // a developer reads.
  if (!Number.isInteger(p.amountAgorot)) {
    throw new TypeError(
      `addPayment: amountAgorot must be an integer number of agorot, got ${p.amountAgorot}`,
    );
  }

  const info = handle().prepare(`
    INSERT INTO payments (
      account_id, student_id, booking_id, date, kind, amount_agorot, status, note, manual_added_at, manual_added_as
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(p.accountId, p.studentId, p.bookingId ?? null, p.date, p.kind,
         p.amountAgorot, p.status, p.note ?? null, manualAdd?.at ?? null, manualAdd?.status ?? null);
  return Number(info.lastInsertRowid);
}

export function addManualPayment(
  charge: Omit<Parameters<typeof addPayment>[0], 'status'>,
  status: 'owed' | 'paid',
  details: Pick<ConfirmInput, 'method' | 'note'>,
  teacherId: number | null = null,
): { id: number; reused: boolean } | { error: 'booking_not_found' | 'booking_charge_exists' | 'outside_scope' } {
  return inTransaction(() => {
    const db = handle();
    const now = Date.now();
    const bookingId = charge.bookingId ?? null;
    if (teacherId !== null && !db.prepare(`
      SELECT 1 FROM (SELECT ? AS booking_id, ? AS student_id) p WHERE ${PAYMENT_TEACHER_SCOPE}
    `).get({ teacherId }, bookingId, charge.studentId)) {
      return { error: 'outside_scope' };
    }
    const duplicate = db.prepare(`
      SELECT id FROM payments
      WHERE student_id = ? AND booking_id IS ? AND date = ? AND kind = ? AND amount_agorot = ?
        AND status != 'void' AND manual_added_as = ? AND manual_added_at >= ?
      ORDER BY id DESC LIMIT 1
    `).get(charge.studentId, bookingId, charge.date, charge.kind, charge.amountAgorot,
      status, new Date(now - 60_000).toISOString()) as { id: number } | undefined;
    if (duplicate) return { id: duplicate.id, reused: true };

    if (bookingId !== null) {
      if (!db.prepare('SELECT 1 FROM bookings_v2 WHERE id = ? AND student_id = ?').get(bookingId, charge.studentId)) {
        return { error: 'booking_not_found' };
      }
      if (db.prepare("SELECT 1 FROM payments WHERE booking_id = ? AND status != 'void'").get(bookingId)) {
        return { error: 'booking_charge_exists' };
      }
    }

    const id = addPayment({ ...charge, status: 'owed' }, { at: new Date(now).toISOString(), status });
    if (status === 'paid') {
      confirmPayment({ chargeId: id, source: 'manual', amountAgorot: charge.amountAgorot, ...details });
    }
    return { id, reused: false };
  });
}

/** Voids the unpaid charges attached to a booking — used when the hour is
 *  released because a downstream step failed. A voided row keeps the
 *  history without being owed. A charge that is already paid is never
 *  voided here: money was received, so it is left for the owner to
 *  reconcile, and its id is returned (and logged) instead. */
export function voidChargeForBooking(bookingId: number): { voided: number[]; paidSkipped: number[] } {
  return inTransaction(() => {
    const db = handle();
    const rows = db.prepare(
      `SELECT id, status FROM payments WHERE booking_id = ? AND status != 'void'`
    ).all(bookingId) as Pick<PaymentRow, 'id' | 'status'>[];
    const voided: number[] = [];
    const paidSkipped: number[] = [];
    const update = db.prepare(`UPDATE payments SET status = 'void' WHERE id = ? AND status != 'paid'`);
    const audit = db.prepare(`
      INSERT INTO payment_events (payment_id, from_status, to_status, source, created_at)
      VALUES (?, ?, 'void', 'system', ?)
    `);
    for (const row of rows) {
      if (row.status === 'paid') { paidSkipped.push(row.id); continue; }
      update.run(row.id);
      audit.run(row.id, row.status, new Date().toISOString());
      voided.push(row.id);
    }
    if (paidSkipped.length) {
      console.error(`[payments] booking ${bookingId} released but charge(s) ${paidSkipped.join(',')} are already paid; left for reconciliation`);
    }
    return { voided, paidSkipped };
  });
}

/** Reverts or voids charges in one transaction. An unknown id or a
 *  processor settlement throws and rolls back the whole batch. */
export function setPaymentStatus(ids: number[], status: 'owed' | 'void'): number {
  return inTransaction(() => {
    const db = handle();
    const lookup = db.prepare(`SELECT status, paid_source FROM payments WHERE id = ?`);
    const update = db.prepare(`
      UPDATE payments SET status = ?, claimed_at = NULL, claim_note = NULL,
        paid_source = NULL, paid_reference = NULL, paid_at = NULL, paid_method = NULL WHERE id = ?
    `);
    const audit = db.prepare(`
      INSERT INTO payment_events (payment_id, from_status, to_status, source, created_at)
      VALUES (?, ?, ?, 'manual', ?)
    `);
    let changed = 0;
    for (const id of ids) {
      const row = lookup.get(id) as Pick<PaymentRow, 'status' | 'paid_source'> | undefined;
      if (!row) throw new Error(`setPaymentStatus: unknown charge ${id}`);
      if (row.paid_source === 'processor') {
        throw new Error(`setPaymentStatus: charge ${id} was paid by a processor`);
      }
      changed += Number(update.run(status, id).changes);
      if (row.status !== status) audit.run(id, row.status, status, new Date().toISOString());
    }
    return changed;
  });
}

/** One charge by id, for confirmation and claim routes. */
export function paymentById(id: number): LedgerPaymentRow | null {
  return (handle().prepare(`SELECT * FROM payments WHERE id = ?`).get(id) as LedgerPaymentRow | undefined) ?? null;
}

export function paymentsExist(ids: number[], teacherId: number | null = null): boolean {
  if (!ids.length) return false;
  // Compared against the DISTINCT count, not ids.length: a duplicate id
  // (e.g. a caller that didn't de-dupe) must not fail this check when every
  // id it names does exist — "every id exists" doesn't say "no repeats".
  const distinct = new Set(ids);
  const placeholders = ids.map(() => '?').join(',');
  const row = handle().prepare(
    `SELECT COUNT(*) AS n FROM payments p WHERE id IN (${placeholders}) AND ${PAYMENT_TEACHER_SCOPE}`
  ).get({ teacherId }, ...ids) as { n: number };
  return row.n === distinct.size;
}

/* Explicit columns: claim_note and paid_reference are not for portal payloads. */
const PORTAL_COLUMNS = 'id, account_id, student_id, booking_id, date, kind, amount_agorot, status, note, claimed_at, paid_at';

export function paymentsForAccount(accountId: number): PaymentRow[] {
  return handle().prepare(
    `SELECT ${PORTAL_COLUMNS} FROM payments WHERE account_id = ? ORDER BY date DESC, id DESC`
  ).all(accountId) as PaymentRow[];
}

const PAYMENT_TEACHER_SCOPE = `(:teacherId IS NULL OR (
  EXISTS (SELECT 1 FROM enrollments e WHERE e.student_id=p.student_id AND e.teacher_id=:teacherId)
  AND (EXISTS (
    SELECT 1 FROM bookings_v2 b WHERE b.id=p.booking_id AND b.student_id=p.student_id
      AND ${BOOKING_ASSIGNED_TEACHER}=:teacherId
  ) OR (p.booking_id IS NULL AND NOT EXISTS (
    SELECT 1 FROM enrollments e WHERE e.student_id=p.student_id AND e.teacher_id IS NOT :teacherId
  )))
))`;

/** One child's charges, newest first. Scoped to the student rather than the
 *  account so a parent viewing one child does not see a sibling's lessons
 *  itemised under their name. */
export function chargesForStudent(studentId: number, teacherId: number | null = null): PaymentRow[] {
  return handle().prepare(
    `SELECT ${PORTAL_COLUMNS} FROM payments p WHERE student_id = ? AND ${PAYMENT_TEACHER_SCOPE} ORDER BY date DESC, id DESC`
  ).all({ teacherId }, studentId) as PaymentRow[];
}

export type AccountBalance = {
  /** Every 'owed' row, whether the lesson has happened or not. */
  owedAgorot: number;
  paidAgorot: number;
  /** 'owed' for a lesson on or before asOf — what a parent actually owes. */
  dueAgorot: number;
  /** 'owed' for a lesson after asOf — booked, not yet given. */
  upcomingAgorot: number;
};

/* There is deliberately no `balanceAgorot: owed − paid` here. A lesson is one
   row whose status FLIPS owed → paid, so a settled lesson leaves the owed sum
   and enters the paid sum — the difference is not a balance, it is
   `−paid_so_far` once everything is settled. It read as a negative debt on the
   parent's board. What a family still owes is `dueAgorot`; what it has been
   charged in total is `paidAgorot + owedAgorot`. */

/* One SELECT shared by the per-account and all-account figures, so the
   tutor's headline total and a parent's balance can never be computed two
   different ways. `void` appears in no branch, which is what makes a
   cancelled lesson stop counting everywhere at once. */
const BALANCE_COLUMNS = `
  COALESCE(SUM(CASE WHEN status = 'owed' THEN amount_agorot END), 0) AS owed,
  COALESCE(SUM(CASE WHEN status = 'paid' THEN amount_agorot END), 0) AS paid,
  COALESCE(SUM(CASE WHEN status = 'owed' AND date <= ? THEN amount_agorot END), 0) AS due,
  COALESCE(SUM(CASE WHEN status = 'owed' AND date >  ? THEN amount_agorot END), 0) AS upcoming
`;

type BalanceRow = { owed: number; paid: number; due: number; upcoming: number };

const toBalance = (row: BalanceRow): AccountBalance => ({
  owedAgorot: row.owed,
  paidAgorot: row.paid,
  dueAgorot: row.due,
  upcomingAgorot: row.upcoming,
});

/**
 * @param asOf `YYYY-MM-DD`. Passed in rather than read from the clock so the
 *             due/upcoming boundary is testable without freezing time, and
 *             so every figure on one page shares one notion of "today".
 */
export function balanceForAccount(accountId: number, asOf: string): AccountBalance {
  const row = handle().prepare(
    `SELECT ${BALANCE_COLUMNS} FROM payments WHERE account_id = ?`
  ).get(asOf, asOf, accountId) as BalanceRow;
  return toBalance(row);
}

/**
 * One child's figures, for the multi-child overview.
 *
 * `balanceForAccount` deliberately sums the whole family, which is the right
 * number for a parent's headline — but it would print the identical figure
 * on every child's card. Same shared columns, filtered one level down, so
 * the per-child cards and the family total cannot be computed two different
 * ways and disagree.
 */
export function balanceForStudent(studentId: number, asOf: string, teacherId: number | null = null): AccountBalance {
  const row = handle().prepare(
    `SELECT ${BALANCE_COLUMNS} FROM payments p WHERE student_id = ? AND ${PAYMENT_TEACHER_SCOPE}`
  ).get({ teacherId }, asOf, asOf, studentId) as BalanceRow;
  return toBalance(row);
}

/** The same query without the account filter — the tutor's headline figure.
 *  Deliberately not a sum over balanceForAccount in JavaScript: two code
 *  paths for one number is how the dashboard and the portal start to
 *  disagree. */
export function balanceAllAccounts(asOf: string): AccountBalance {
  const row = handle().prepare(
    `SELECT ${BALANCE_COLUMNS} FROM payments`
  ).get(asOf, asOf) as BalanceRow;
  return toBalance(row);
}

type CollectedMonth = { month: string; amountAgorot: number; approximateAgorot: number };
type FinanceException = {
  type: 'paid_cancelled_booking' | 'stale_claim';
  chargeId: number;
  studentCode: string;
  studentName: string;
  date: string;
  amountAgorot: number;
};

/** Dates are inclusive Israel calendar days. Collections use the full range.
 * Outstanding debt and claims use the current ledger with `to` as the age
 * cutoff. Paid cancellations stay visible for reconciliation across ranges. */
export function financeSummary({ from, to }: { from: string; to: string }) {
  const db = handle();
  const totals = db.prepare(`
    SELECT ${BALANCE_COLUMNS},
      COALESCE(SUM(amount_agorot) FILTER (WHERE status = 'owed' AND date BETWEEN date(?, '-30 days') AND ?), 0) AS recent,
      COALESCE(SUM(amount_agorot) FILTER (WHERE status = 'owed' AND date >= date(?, '-60 days') AND date < date(?, '-30 days')), 0) AS middle,
      date(?, '-7 days') AS staleBefore
    FROM payments
  `).get(to, to, to, to, to, to, to) as BalanceRow & { recent: number; middle: number; staleBefore: string };

  const paid = db.prepare(`
    SELECT amount_agorot, paid_at, date FROM payments
    WHERE status = 'paid' AND (
      (paid_at IS NULL AND date BETWEEN ? AND ?)
      OR (paid_at >= date(?, '-1 day') AND paid_at < date(?, '+1 day'))
    )
  `).all(from, to, from, to) as Pick<LedgerPaymentRow, 'amount_agorot' | 'paid_at' | 'date'>[];
  const months = new Map<string, CollectedMonth>();
  for (const row of paid) {
    const day = row.paid_at === null ? row.date : israelDay(row.paid_at);
    if (day < from || day > to) continue;
    const month = day.slice(0, 7);
    const totals = months.get(month) ?? { month, amountAgorot: 0, approximateAgorot: 0 };
    totals.amountAgorot += row.amount_agorot;
    if (row.paid_at === null) totals.approximateAgorot += row.amount_agorot;
    months.set(month, totals);
  }

  const followups = db.prepare(`
    SELECT p.id AS chargeId, s.code AS studentCode, s.name AS studentName,
      p.date, p.amount_agorot AS amountAgorot, p.status, p.claimed_at
    FROM payments p
    JOIN students_v2 s ON s.id = p.student_id
    LEFT JOIN bookings_v2 b ON b.id = p.booking_id
    WHERE (p.status = 'paid' AND b.status = 'cancelled')
      OR (p.status = 'owed' AND p.claimed_at IS NOT NULL)
    ORDER BY p.date DESC, p.id DESC
  `).all() as (Omit<FinanceException, 'type'> & { status: string; claimed_at: string | null })[];
  const exceptions: FinanceException[] = [];
  let pendingClaims = 0;
  for (const { status, claimed_at, ...charge } of followups) {
    if (status === 'paid') {
      exceptions.push({ ...charge, type: 'paid_cancelled_booking' });
    } else if (claimed_at) {
      const day = israelDay(claimed_at);
      if (!day || day > to) continue;
      pendingClaims++;
      if (day < totals.staleBefore) {
        exceptions.push({ ...charge, date: day, type: 'stale_claim' });
      }
    }
  }

  return {
    from, to,
    collectedByMonth: [...months.values()].sort((a, b) => b.month.localeCompare(a.month)),
    dueAgorot: totals.due,
    ageing: {
      days0To30: totals.recent,
      days31To60: totals.middle,
      daysOver60: totals.due - totals.recent - totals.middle,
    },
    pendingClaims,
    exceptions,
  };
}

export type FinanceSummary = ReturnType<typeof financeSummary>;

export function financeDefaultFrom(to: string): string {
  const firstMonth = new Date(`${to.slice(0, 7)}-01T00:00:00Z`);
  firstMonth.setUTCMonth(firstMonth.getUTCMonth() - 5);
  return israelDay(firstMonth.toISOString());
}

/**
 * Dates here are Israel's (see israelDay in $lib/dates.ts), never
 * `iso.slice(0, 10)`. Booking slots are minted with `toISOString()`,
 * so they carry a UTC date — and a lesson at 01:00 Israel time is on the
 * PREVIOUS day in UTC. Slicing would date its charge a day early, which
 * moves it across the due/upcoming boundary in §5 without anyone touching
 * the money. Today's booking windows happen to end at 21:00 (18:00Z, same
 * day) so a slice would work by luck; this does not depend on that luck
 * surviving a change to the windows.
 *
 * The date a lesson falls on, in the tutor's timezone.
 */
export const lessonDateInIsrael = (iso: string): string => israelDay(iso);

/** Today, for the due/upcoming boundary. */
export const todayInIsrael = (): string => israelToday();
