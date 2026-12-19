/**
 * Sets the status of one or more charges. Tutor-only.
 *
 * Every id is checked to exist before anything is written, so a batch
 * naming one bad id changes nothing at all. Half-applying an update to a
 * ledger leaves the tutor with a figure she cannot reconcile and no way to
 * tell which rows moved.
 */
import { json } from '$server/runtime-responses.ts';
import { teacherFilter } from '$server/tutor-scope.ts';
import { paymentBatchIds } from '$server/payments/batch.ts';
import { currentTutor, apiAuthDenied } from '$server/auth.ts';
import { readJson } from '$server/http.ts';
import { setPaymentStatus, paymentsExist, paymentById } from '$server/payments.ts';
import { confirmPayment, manualPaymentDetails, PaymentConfirmationError } from '$server/payments/confirmation.ts';
import { inTransaction } from '$server/db.ts';
import type { RequestHandler } from '$server/runtime-responses.ts';

const STATUSES = new Set(['owed', 'paid', 'void']);
const CONFIRMATION_ERRORS = {
  unknown_charge: { status: 400, message: 'החיוב לא נמצא. רעננו את הדף.' },
  amount_mismatch: { status: 400, message: 'סכום החיוב השתנה. בדקו את הסכום המעודכן ונסו שוב.' },
  void_charge: { status: 409, message: 'החיוב בוטל ואי אפשר לאשר עליו תשלום.' },
  reference_conflict: { status: 409, message: 'אסמכתת התשלום מתנגשת עם אישור קיים. בדקו את האסמכתה.' },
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
  if (!STATUSES.has(status)) return json({ error: 'סטטוס התשלום לא מוכר. רעננו את הדף ונסו שוב.' }, { status: 400 });
  try {
    return inTransaction(() => {
      const tutor = currentTutor(event.locals.tutor!);
      if (!tutor) return json({ error: 'unauthorized' }, { status: 401 });
      const teacherId = teacherFilter(tutor);
      if (teacherId !== null && !paymentsExist(ids, teacherId)) return json({ error: 'החיוב לא נמצא. רעננו את הדף.' }, { status: 404 });
      if (status !== 'paid') {
        if (!paymentsExist(ids)) return json({ code: 'unknown_charge', error: 'החיוב לא נמצא. רעננו את הדף.' }, { status: 400 });
        return json({ updated: setPaymentStatus(ids, status as 'owed' | 'void') });
      }
      const { amountAgorot, reference } = body;
      if (amountAgorot != null && (typeof amountAgorot !== 'number' || !Number.isSafeInteger(amountAgorot))) {
        return json({ error: 'הסכום לא תקין. בדקו אותו ונסו שוב.' }, { status: 400 });
      }
      if (reference != null && (typeof reference !== 'string' || reference.length > 200)) {
        return json({ error: 'האסמכתה ארוכה מדי. אפשר עד 200 תווים.' }, { status: 400 });
      }
      if ((amountAgorot != null || reference != null) && ids.length > 1) {
        return json({ error: 'סכום או אסמכתה רושמים לחיוב אחד בכל פעם.' }, { status: 400 });
      }
      const details = manualPaymentDetails(body.method, body.note);
      const updated = ids.reduce((n, id) => {
        const charge = paymentById(id);
        if (!charge) throw new PaymentConfirmationError('unknown_charge', `Unknown charge ${id}`);
        const { changed } = confirmPayment({
          chargeId: id, source: 'manual', amountAgorot: amountAgorot ?? charge.amount_agorot, reference, ...details,
        });
        return n + Number(changed);
      }, 0);
      return json({ updated });
    });
  } catch (error) {
    if (status !== 'paid') return json({ error: 'אי אפשר לשנות את החיוב הזה במצב הנוכחי. רעננו את הדף.' }, { status: 409 });
    if (error instanceof PaymentConfirmationError) {
      const { status, message } = CONFIRMATION_ERRORS[error.code];
      return json({ code: error.code, error: message }, { status });
    }
    if (error instanceof TypeError) return json({ error: error.message }, { status: 400 });
    throw error;
  }
};
