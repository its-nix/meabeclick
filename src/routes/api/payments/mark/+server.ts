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
import { confirmPayment, manualPaymentDetails, PaymentConfirmationError } from '$server/payments/confirmation.ts';
import { inTransaction } from '$server/db.ts';
import type { RequestHandler } from './$types';

const STATUSES = new Set(['owed', 'paid', 'void']);
const CONFIRMATION_ERRORS = {
  unknown_charge: { status: 400, message: 'Charge not found' },
  amount_mismatch: { status: 400, message: 'The amount does not match the charge' },
  void_charge: { status: 409, message: 'A void charge cannot be confirmed' },
  reference_conflict: { status: 409, message: 'Payment reference conflicts with an existing confirmation' },
} satisfies Record<PaymentConfirmationError['code'], { status: number; message: string }>;

export const POST: RequestHandler = async (event) => {
  const denied = apiAuthDenied(event);
  if (denied) return denied;

  const parsed = await readJson(event.request);
  if (parsed instanceof Response) return parsed;
  const body = (parsed ?? {}) as Record<string, unknown>;

  const ids = paymentBatchIds(body.ids);
  if (ids instanceof Response) return ids;
  const status = String(body.status ?? '');
  if (!STATUSES.has(status)) return json({ error: 'unknown status' }, { status: 400 });
  const tutor = event.locals.tutor!;
  if (tutor.role === 'tutor' && ids.some(id => {
    const charge = paymentById(id);
    return !charge || !canAccessStudent(tutor, charge.student_id);
  })) return json({ error: 'unknown payment' }, { status: 404 });

  if (status === 'paid') {
    const { amountAgorot, reference } = body;
    if (amountAgorot != null && (typeof amountAgorot !== 'number' || !Number.isSafeInteger(amountAgorot))) {
      return json({ error: 'The amount must be an integer number of agorot' }, { status: 400 });
    }
    if (reference != null && (typeof reference !== 'string' || reference.length > 200)) {
      return json({ error: 'The reference must be text up to 200 characters' }, { status: 400 });
    }
    if ((amountAgorot != null || reference != null) && ids.length > 1) {
      return json({ error: 'An amount or reference applies to one charge' }, { status: 400 });
    }
    /* The tutor's hand confirmation. confirmPayment is the only code that
       sets a charge paid; one bad row rolls the whole batch back. */
    try {
      const details = manualPaymentDetails(body.method, body.note);
      const updated = inTransaction(() => ids.reduce((n, id) => {
        const charge = paymentById(id);
        if (!charge) throw new PaymentConfirmationError('unknown_charge', `Unknown charge ${id}`);
        const { changed } = confirmPayment({
          chargeId: id, source: 'manual', amountAgorot: amountAgorot ?? charge.amount_agorot, reference, ...details,
        });
        return n + Number(changed);
      }, 0));
      return json({ updated });
    } catch (error) {
      if (error instanceof PaymentConfirmationError) {
        const { status, message } = CONFIRMATION_ERRORS[error.code];
        return json({ code: error.code, error: message }, { status });
      }
      if (error instanceof TypeError) return json({ error: error.message }, { status: 400 });
      throw error;
    }
  }
  if (!paymentsExist(ids)) return json({ code: 'unknown_charge', error: 'Charge not found' }, { status: 400 });
  try {
    return json({ updated: setPaymentStatus(ids, status as 'owed' | 'void') });
  } catch {
    /* A processor-settled charge cannot be un-paid here, and a booking keeps
       at most one live charge; both refusals change nothing. */
    return json({ error: 'cannot change this payment' }, { status: 409 });
  }
};
