/**
 * GET /api/availability?bookingId=<id> returns move options for an occurrence
 * owned by the signed-in payer, using its stored learner, subject and duration.
 *
 * GET /api/availability?duration=45|90|135[&tutor=<id>]
 *
 * The free lesson slots of the coming week: the union of each candidate
 * tutor's own free slots (src/lib/server/tutor-slots.ts holds the rules),
 * from their own teaching hours (or, in calendar mode, the tagged windows
 * of their own calendar), their own busy addresses and the lessons they
 * hold here. Another tutor's lesson never blocks a slot.
 *
 * Whose hours (docs/superpowers/specs/2026-10-17-per-tutor-booking-design.md):
 *   - ?tutor=<id>: that tutor only, if they take bookings — the reload
 *     after a TUTOR_BUSY answer from /api/book;
 *   - a signed-in family: their tutors (everyone, if they have none yet);
 *   - anyone else: every tutor who takes bookings.
 * Which tutor a slot belongs to is never in the answer.
 */
import { json } from '$server/runtime-responses.ts';
import { allowAvailabilityRead } from '$server/booking-rate-limit.ts';
import { moveAvailability } from '$server/booking-schedule.ts';
import { resolveFamilyAccess } from '$server/family.ts';
import { fetchTutorBusy } from '$server/calendar.ts';
import { readBookingsFor } from '$server/entities.ts';
import { availabilityCandidates } from '$server/tutor-candidates.ts';
import { toTutorCalendar, tutorDay } from '$server/tutor-day.ts';
import { busyAddresses } from '$server/tutor-settings.ts';
import { buildBookingWindow, tutorSlots, unionSlots } from '$server/tutor-slots.ts';
import type { RequestHandler } from '$server/runtime-responses.ts';

const VALID_DURATIONS = [45, 90, 135];

export const GET: RequestHandler = async ({ url, locals, getClientAddress }) => {
  const headers = {
    // Never let a browser reuse an old answer: a slot that was free a
    // minute ago may be booked now, and a stale list is how two parents
    // get the same hour.
    'Cache-Control': 'no-store, max-age=0',
  };

  if (!allowAvailabilityRead(getClientAddress())) {
    return json({ error: 'בדקנו הרבה שעות בזמן קצר. נסו שוב בעוד רגע.' }, { status: 429, headers: { ...headers, 'Retry-After': '60' } });
  }

  try {
    if (url.searchParams.has('bookingId')) {
      const access = locals.family && resolveFamilyAccess(locals.family);
      if (!access) return json({ error: 'unauthorized' }, { status: 401, headers });
      if (!access.canSeeParentView && !access.isSelf) return json({ error: 'forbidden' }, { status: 403, headers });
      const rawBookingId = url.searchParams.get('bookingId') ?? '';
      const bookingId = /^\d{1,15}$/.test(rawBookingId) ? Number(rawBookingId) : NaN;
      if (!Number.isSafeInteger(bookingId) || bookingId <= 0) {
        return json({ error: 'invalid bookingId' }, { status: 400, headers });
      }
      const result = await moveAvailability({ bookingId, accountId: access.account.id, actor: access.identity });
      if (result.ok) return json({ slots: result.slots }, { headers });
      const status = result.reason === 'not-found' ? 404 : result.reason === 'not-allowed' ? 403 : 409;
      return json({ error: result.reason }, { status, headers });
    }

    /* Digits only: parseInt would read "45minutes" as 45. */
    const rawDuration = url.searchParams.get('duration') ?? '';
    const durationMin = /^\d{1,3}$/.test(rawDuration) ? Number(rawDuration) : NaN;
    if (!VALID_DURATIONS.includes(durationMin)) {
      return json({ error: 'duration חייב להיות 45, 90 או 135' }, { status: 400, headers });
    }

    const rawTutor = url.searchParams.get('tutor') ?? '';
    const asked = /^\d{1,15}$/.test(rawTutor) ? Number(rawTutor) : NaN;
    const tutors = availabilityCandidates({
      tutorId: Number.isInteger(asked) && asked > 0 ? asked : null,
      accountId: locals.family?.kind === 'account' ? locals.family.id : null,
    });
    const { days, timeMin, timeMax } = buildBookingWindow();
    if (!days.length || !timeMin || !timeMax) {
      return json({ slots: [], message: 'no_days' }, { headers });
    }

    const perTutor = await Promise.all(tutors.map(async t => {
      const read = await fetchTutorBusy({ id: t.id, name: t.name, addresses: busyAddresses(t) }, timeMin, timeMax);
      /* Lessons booked here are busy too — and they may not be in the
         calendar at all when no service account is configured to write them. */
      const bookings = readBookingsFor(t.id, timeMin, timeMax);
      return { read, bookings, slots: tutorSlots(days, tutorDay(t, toTutorCalendar(t, read), bookings), durationMin) };
    }));

    return json({
      slots: unionSlots(perTutor.map(p => p.slots)),
      /* Every tutor offered here reads their own calendars (takesBookings),
         so this is false only when nobody can be offered at all.
         calendarFailures says how many of `calendars` did not come through
         this time, so the page can say the times are unconfirmed. */
      calendarConnected: tutors.length > 0,
      calendars: perTutor.reduce((n, p) => n + p.read.total, 0),
      calendarFailures: perTutor.reduce((n, p) => n + p.read.failed, 0),
      booked: perTutor.reduce((n, p) => n + p.bookings.length, 0),
    }, { headers });
  } catch (err) {
    // The cause stays in the log: a message from the calendar or the database is not for a visitor.
    console.error('[availability]', err);
    return json({ error: 'לא הצלחנו לבדוק את השעות הפנויות. נסו שוב בעוד רגע.' }, { status: 500, headers });
  }
};
