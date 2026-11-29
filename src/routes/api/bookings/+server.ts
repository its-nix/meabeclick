import { json } from '@sveltejs/kit';
import { cancelBooking, listUpcomingForAccount, moveBooking } from '$server/booking-schedule.ts';
import { resolveFamilyAccess } from '$server/family.ts';
import { readJson } from '$server/http.ts';
import type { RequestHandler } from './$types';

const headers = { 'Cache-Control': 'no-store' };
const isoInstant = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;

export const GET: RequestHandler = ({ locals }) => {
  const access = locals.family ? resolveFamilyAccess(locals.family) : null;
  if (!access) return json({ error: 'unauthorized' }, { status: 401, headers });
  const bookings = listUpcomingForAccount(access.account.id);
  if (!access.student) return json({ bookings }, { headers });

  const studentId = access.student.id;
  return json({
    bookings: bookings.filter(booking => booking.studentId === studentId).map(booking => ({
      ...booking,
      canCancel: access.isSelf && booking.canCancel,
      canMove: access.isSelf && booking.canMove,
    })),
  }, { headers });
};

export const POST: RequestHandler = async ({ locals, request }) => {
  const access = locals.family ? resolveFamilyAccess(locals.family) : null;
  if (!access) return json({ error: 'unauthorized' }, { status: 401, headers });
  if (!(access.canSeeParentView || access.isSelf)) return json({ error: 'forbidden' }, { status: 403, headers });

  const parsed = await readJson(request);
  if (parsed instanceof Response) return parsed;
  const { action, bookingId, newStart } = (parsed ?? {}) as Record<string, unknown>;
  if (typeof bookingId !== 'number' || !Number.isSafeInteger(bookingId) || bookingId <= 0) {
    return json({ error: 'invalid bookingId' }, { status: 400, headers });
  }
  const input = { bookingId, accountId: access.account.id, actor: access.identity };

  if (action === 'cancel') {
    const outcome = cancelBooking(input);
    return json(outcome, { status: outcomeStatus(outcome), headers });
  }
  if (action === 'move') {
    if (typeof newStart !== 'string' || !isoInstant.test(newStart) || !Number.isFinite(Date.parse(newStart))) {
      return json({ error: 'invalid newStart' }, { status: 400, headers });
    }
    const outcome = await moveBooking({ ...input, newStart });
    return json(outcome, { status: outcomeStatus(outcome), headers });
  }
  return json({ error: 'invalid action' }, { status: 400, headers });
};

function outcomeStatus(outcome: { ok: true } | { ok: false; reason: string }): number {
  if (outcome.ok) return 200;
  if (outcome.reason === 'not-found') return 404;
  if (outcome.reason === 'not-allowed') return 403;
  return 409;
}
