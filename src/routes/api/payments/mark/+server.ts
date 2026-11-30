/**
 * Sets the status of one or more charges. Tutor-only.
 *
 * Every id is checked to exist before anything is written, so a batch
 * naming one bad id changes nothing at all. Half-applying an update to a
 * ledger leaves the tutor with a figure she cannot reconcile and no way to
 * tell which rows moved.
 */
import { json } from '@sveltejs/kit';
import { canAccessStudent } from '$server/tutor-scope.ts';
import { paymentBatchIds } from '$server/payments/batch.ts';
import { apiAuthDenied } from '$server/auth.ts';
import { readJson } from '$server/http.ts';
import { setPaymentStatus, paymentsExist, paymentById } from '$server/payments.ts';
import { confirmPayment } from '$server/payments/confirmation.ts';
import { inTransaction } from '$server/db.ts';
import type { RequestHandler } from './$types';

const STATUSES = new Set(['owed', 'paid', 'void']);

export const POST: RequestHandler = async (event) => {
  const denied = apiAuthDenied(event);
  if (denied) return denied;

  const parsed = await readJson(event.request);
  if (parsed instanceof Response) return parsed;
  const body = (parsed ?? {}) as { ids?: unknown; status?: unknown };
  const ids = paymentBatchIds(body.ids);
  if (ids instanceof Response) return ids;
  const status = String(body.status ?? '');
  if (!STATUSES.has(status)) return json({ error: 'unknown status' }, { status: 400 });
  const tutor = event.locals.tutor!;
  if (tutor.role === 'tutor' && ids.some(id => {
    const charge = paymentById(id);
    return !charge || !canAccessStudent(tutor, charge.student_id);
  })) return json({ error: 'unknown payment' }, { status: 404 });
  if (!paymentsExist(ids)) return json({ error: 'unknown payment' }, { status: 400 });

  if (status === 'paid') {
    /* The tutor's hand confirmation. confirmPayment is the only code that
       sets a charge paid; one bad row rolls the whole batch back. */
    try {
      const updated = inTransaction(() => ids.reduce((n, id) => {
        const charge = paymentById(id)!;
        return n + (confirmPayment({ chargeId: id, source: 'manual', amountAgorot: charge.amount_agorot }).changed ? 1 : 0);
      }, 0));
      return json({ updated });
    } catch { return json({ error: 'cannot confirm payment' }, { status: 400 }); }
  }
  try {
    return json({ updated: setPaymentStatus(ids, status as 'owed' | 'void') });
  } catch {
    /* A processor-settled charge cannot be un-paid here, and a booking keeps
       at most one live charge; both refusals change nothing. */
    return json({ error: 'cannot change this payment' }, { status: 409 });
  }
};
