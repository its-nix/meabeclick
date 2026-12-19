/**
 * One student's charges, for the tutor's dashboard.
 *
 * Tutor-only. A family reads its own figures through /api/portal, scoped by
 * their session; this endpoint takes an arbitrary student code and so must
 * never be reachable by a family session.
 */
import { json } from '$server/runtime-responses.ts';
import { inTransaction } from '$server/db.ts';
import { currentTutor, apiAuthDenied } from '$server/auth.ts';
import { teacherFilter, scopedStudent } from '$server/tutor-scope.ts';
import { addManualPayment, chargesForStudent, balanceForAccount, balanceForStudent, todayInIsrael } from '$server/payments.ts';
import { manualPaymentDetails } from '$server/payments/confirmation.ts';
import { readJson } from '$server/http.ts';
import type { RequestHandler } from '$server/runtime-responses.ts';

export const GET: RequestHandler = (event) => {
  const denied = apiAuthDenied(event);
  if (denied) return denied;

  const code = event.url.searchParams.get('student') ?? '';
  const tutor = event.locals.tutor!;
  const student = scopedStudent(tutor, code);
  if (!student) return json({ error: 'לא מצאנו את התיק הזה. רעננו את הדף.' }, { status: 404 });

  return json({
    charges: chargesForStudent(student.id, teacherFilter(tutor)),
    balance: tutor.role === 'owner'
      ? balanceForAccount(student.account_id, todayInIsrael())
      : balanceForStudent(student.id, todayInIsrael(), teacherFilter(tutor)),
  }, { headers: { 'Cache-Control': 'no-store' } });
};

export const POST: RequestHandler = async (event) => {
  const denied = apiAuthDenied(event);
  if (denied) return denied;
  const parsed = await readJson(event.request);
  if (parsed instanceof Response) return parsed;
  if (!parsed || typeof parsed !== 'object') return json({ error: 'לא הצלחנו לקרוא את פרטי החיוב. רעננו את הדף ונסו שוב.' }, { status: 400 });
  const body = parsed as Record<string, unknown>;
  const student = scopedStudent(event.locals.tutor!, String(body.studentCode ?? ''));
  const amount = Number(body.amountAgorot);
  const date = String(body.date ?? '').trim();
  const kind = body.kind ?? 'single';
  const bookingId = body.bookingId ?? null;
  if (!student) return json({ error: 'לא מצאנו את התיק הזה. רעננו את הדף.' }, { status: 404 });
  if (!date || !Number.isSafeInteger(amount) || amount <= 0 || (kind !== 'single' && kind !== 'double' && kind !== 'triple')) {
    return json({ error: 'לא הצלחנו לקרוא את פרטי החיוב. רעננו את הדף ונסו שוב.' }, { status: 400 });
  }
  if (bookingId !== null && (typeof bookingId !== 'number' || !Number.isSafeInteger(bookingId) || bookingId <= 0)) {
    return json({ error: 'השיעור שנבחר לא תקין. בחרו שיעור מהרשימה.' }, { status: 400 });
  }
  let details;
  try {
    details = body.paid ? manualPaymentDetails(body.method, body.paymentNote) : {};
  } catch (error) {
    if (error instanceof TypeError) return json({ error: error.message }, { status: 400 });
    throw error;
  }
  const result = inTransaction(() => {
    const tutor = currentTutor(event.locals.tutor!);
    if (!tutor) return json({ error: 'unauthorized' }, { status: 401 });
    return addManualPayment({
      accountId: student.account_id, studentId: student.id, date, bookingId, kind,
      amountAgorot: amount, note: String(body.note ?? '').slice(0, 1000) || null,
    }, body.paid ? 'paid' : 'owed', details, teacherFilter(tutor));
  });
  if (result instanceof Response) return result;
  if ('id' in result) return json(result);
  if (result.error === 'outside_scope') return json({ error: 'החיוב לא נמצא. רעננו את הדף.' }, { status: 404 });
  if (result.error === 'booking_charge_exists') {
    return json({ error: 'לשיעור הזה כבר רשום חיוב. אפשר לעדכן אותו ברשימת החיובים.' }, { status: 409 });
  }
  return json({ error: 'השיעור הזה לא נמצא בתיק. בחרו שיעור מהרשימה.' }, { status: 400 });
};
