/**
 * The payment confirmation for one paid charge.
 *
 * Readable by the payer of record only, the same rule /api/payments/claim
 * applies: an account session that holds the charge's account, or the
 * self-paying adult's own session. A child's session, another family, a
 * missing id, an unpaid charge and a void one all get the same 404, so the
 * page never confirms that a charge exists for anyone else.
 */
import type { ReceiptPageData } from '$lib/frontend-tutor-contract.ts';
import { error } from '$server/runtime-responses.ts';
import { resolveFamilyAccess } from '$server/family.ts';
import { paymentById } from '$server/payments.ts';
import { PLANS } from '$lib/plans.ts';
import { KIND_LABEL, confirmationNumber } from '$lib/family-format.ts';
import type { RequestEvent } from '$server/runtime-responses.ts';

const NOT_FOUND = 'לא נמצא';

export const load = ({ locals, params, setHeaders }: Pick<RequestEvent<{ id: string }>, 'locals' | 'params' | 'setHeaders'>): ReceiptPageData => {
  const access = locals.family ? resolveFamilyAccess(locals.family) : null;
  if (!access || !(access.canSeeParentView || access.isSelf)) error(404, NOT_FOUND);

  const id = /^\d+$/.test(params.id) ? Number(params.id) : null;
  const charge = id === null ? null : paymentById(id);
  if (!charge || charge.status !== 'paid' || charge.account_id !== access.account.id) error(404, NOT_FOUND);

  const student = access.students.find(s => s.id === charge.student_id);
  if (!student) error(404, NOT_FOUND);

  setHeaders({ 'cache-control': 'private, no-store' });
  const plan = PLANS.find(p => p.kind === charge.kind) ?? null;
  return {
    confirmation: confirmationNumber(charge.id),
    payerName: access.account.name,
    studentName: student.name,
    lessonDate: charge.date,
    lessonKind: KIND_LABEL[charge.kind] ?? charge.kind,
    lessonMinutes: plan?.minutes ?? null,
    amountAgorot: charge.amount_agorot,
    paidAt: charge.paid_at,
  };
};
