/**
 * Where the confirmation email's link lands. It SHOWS the held booking and
 * offers a button; it never confirms by itself. Mail scanners and link
 * previews open links, and a confirm-on-GET would let a family's own
 * scanner accept a stranger's booking. The button POSTs { confirm } to
 * /api/book. See pending-bookings.ts.
 */
import { verifyPendingToken } from '$server/family-auth.ts';
import { planFor } from '$lib/plans.ts';
import { getTeacher } from '$server/entities.ts';
import { confirmedOutcome, pendingById } from '$server/pending-bookings.ts';
import type { ConfirmationPageData } from '$lib/booking-frontend.ts';

const when = (iso: string): string => new Intl.DateTimeFormat('he-IL', {
  timeZone: 'Asia/Jerusalem', weekday: 'long', day: 'numeric', month: 'long',
  hour: '2-digit', minute: '2-digit', hour12: false,
}).format(new Date(iso));

export function confirmationPageData(token: string): ConfirmationPageData {
  const id = verifyPendingToken(token);
  if (id === null) return { valid: false as const };
  const receipt = confirmedOutcome(id);
  if (receipt) return {
    valid: false as const, token,
    confirmed: receipt.outcome.status === 200,
    error: typeof receipt.outcome.body.error === 'string' ? receipt.outcome.body.error : undefined,
  };
  const held = pendingById(id);
  if (!held || (held.body.weeks !== undefined && held.body.weeks !== 1)) return { valid: false as const };
  return {
    valid: true as const,
    token,
    studentName: String(held.body.name ?? ''),
    subject: String(held.body.subject ?? ''),
    when: when(held.body.start),
    price: planFor(held.body.durationMin)?.shekels ?? null,
    tutorName: held.teacherId === null ? null : getTeacher(held.teacherId)?.name ?? null,
  };
}
