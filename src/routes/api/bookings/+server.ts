import { randomUUID } from 'node:crypto';
import { json } from '$server/runtime-responses.ts';
import { cancelBooking, listUpcomingForAccount, moveBooking } from '$server/booking-schedule.ts';
import { bookingCancelledEmails, bookingMovedEmails, sendBookingMessages } from '$server/booking-messages.ts';
import { bookingEvent } from '$server/booking-event.ts';
import { bookingInstant, flagCalendarFailure, handle } from '$server/db.ts';
import { lessonTeacher } from '$server/entities.ts';
import { shell } from '$server/email.ts';
import { CalendarInsertError, cancelLessonEvent, createLessonEvent, serviceAccount, updateLessonEvent, type LessonEventResult } from '$server/lesson-calendar.ts';
import { lessonPlace, type LessonMode } from '$lib/lesson-mode.ts';
import { SUBJECT } from '$lib/subjects.ts';
import { resolveFamilyAccess } from '$server/family.ts';
import { readJson } from '$server/http.ts';
import { withBookingSideEffects } from '$server/booking-side-effects.ts';
import type { RequestHandler } from '$server/runtime-responses.ts';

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

  if (action !== 'cancel' && action !== 'move') return json({ error: 'invalid action' }, { status: 400, headers });
  const start = typeof newStart === 'string' && isoInstant.test(newStart) && Number.isFinite(Date.parse(newStart)) ? newStart : null;
  if (action === 'move' && !start) return json({ error: 'invalid newStart' }, { status: 400, headers });

  return withBookingSideEffects([bookingId], async () => {
    const before = lessonForChange(bookingId, input.accountId);
    if (action === 'cancel') {
      const outcome = cancelBooking(input);
      if (outcome.ok && before) {
        await afterChange(bookingId, 'cancellation delivery', () =>
          notifyCancellation(before, access.account.email, outcome.paidChargeIdsNeedingReview));
      }
      if (!outcome.ok && outcome.reason === 'already-cancelled' && before?.eventId) {
        await afterChange(bookingId, 'calendar cancellation retry', () => removeCalendarEvent(before));
      }
      return json(outcome, { status: outcomeStatus(outcome), headers });
    }

    const outcome = await moveBooking({ ...input, newStart: start! });
    if (outcome.ok && before) {
      await afterChange(bookingId, 'move delivery', () =>
        notifyMove(before, access.account, outcome.start, outcome.teacherId, bookingInstant(before.start) !== bookingInstant(outcome.start)));
    }
    return json(outcome, { status: outcomeStatus(outcome), headers });
  });
};

function outcomeStatus(outcome: { ok: true } | { ok: false; reason: string }): number {
  if (outcome.ok) return 200;
  if (outcome.reason === 'not-found') return 404;
  if (outcome.reason === 'not-allowed') return 403;
  return 409;
}

type ChangeLesson = {
  id: number; name: string; subject: string | null; level: string | null;
  start: string; end: string; durationMin: number | null; teacherId: number | null;
  mode: LessonMode | null; eventId: string | null; calendarId: string | null; createPending: number; request: string | null;
};

function lessonForChange(id: number, accountId: number): ChangeLesson | undefined {
  return handle().prepare(`
    SELECT b.id, s.name, b.start, b."end", b.duration AS durationMin, b.mode,
      b.calendar_event_id AS eventId, b.event_calendar_id AS calendarId, b.event_create_pending AS createPending, b.teacher_id AS teacherId, e.subject, e.level,
      (SELECT text FROM lesson_requests WHERE booking_id = b.id ORDER BY id LIMIT 1) AS request
    FROM bookings_v2 b JOIN students_v2 s ON b.student_id = s.id
    LEFT JOIN enrollments e ON e.id = b.enrollment_id
    WHERE b.id = ? AND s.account_id = ?
  `).get(id, accountId) as ChangeLesson | undefined;
}

function snapshot(booking: ChangeLesson, teacher = lessonTeacher(booking.teacherId), start = booking.start) {
  return {
    start,
    durationMin: booking.durationMin ?? (Date.parse(booking.end) - Date.parse(booking.start)) / 60_000,
    subject: booking.subject ?? SUBJECT,
    tutor: { id: teacher?.id ?? null, name: teacher?.name ?? 'המורה' },
    place: lessonPlace(booking.mode, teacher?.meet_url ?? null),
  };
}

function reportCalendarResult(booking: ChangeLesson, result: LessonEventResult) {
  if (!result.ok) {
    const detail = result.reason === 'failed' ? result.detail : result.reason;
    console.error(`[bookings] calendar change failed for booking ${booking.id}: ${detail}`);
    if (result.reason !== 'no-event-id') {
      try {
        flagCalendarFailure(booking, detail, booking.teacherId);
      } catch (err) {
        console.error(`[bookings] could not flag calendar failure for booking ${booking.id}:`, err);
      }
    }
  }
}

async function afterChange(bookingId: number, operation: string, work: () => Promise<unknown>) {
  try {
    await work();
  } catch (err) {
    console.error(`[bookings] ${operation} failed for booking ${bookingId}:`, err);
  }
}

async function removeCalendarEvent(booking: ChangeLesson) {
  if (!booking.eventId) return;
  const result = await cancelLessonEvent(serviceAccount(), booking.calendarId ?? '', booking.eventId);
  if (result.ok) {
    handle().prepare(`UPDATE bookings_v2 SET calendar_event_id = NULL, event_calendar_id = NULL,
      event_create_pending = 0 WHERE id = ? AND calendar_event_id = ? AND event_calendar_id IS ?`)
      .run(booking.id, booking.eventId, booking.calendarId);
  } else {
    reportCalendarResult(booking, result);
  }
}

async function notifyCancellation(booking: ChangeLesson, email: string | null, paidIds: number[]) {
  const teacher = lessonTeacher(booking.teacherId);
  const lesson = snapshot(booking, teacher);
  await Promise.all([
    afterChange(booking.id, 'calendar cancellation', () => removeCalendarEvent(booking)),
    afterChange(booking.id, 'cancellation email', async () => {
      const messages = bookingCancelledEmails({
        booking: lesson, tutor: lesson.tutor, student: { name: booking.name }, family: { email },
      });
      const note = `חיובים לבדיקה ידנית: ${paidIds.map(id => `#${id}`).join(', ')}`;
      await sendBookingMessages(messages.map(message => message.audience === 'tutor' && paidIds.length ? {
        ...message, text: `${message.text}\n\n${note}`, html: message.html + shell(`<p>${note}</p>`),
      } : message));
    }),
  ]);
}

async function notifyMove(
  booking: ChangeLesson, account: { email: string | null; phone: string | null },
  start: string, teacherId: number | null, changed: boolean,
) {
  const oldTeacher = lessonTeacher(booking.teacherId);
  const teacher = lessonTeacher(teacherId);
  const before = snapshot(booking, oldTeacher);
  const after = snapshot(booking, teacher, start);
  await Promise.all([
    afterChange(booking.id, 'calendar move', () =>
      syncMovedEvent(booking, account, after, teacher?.calendar_id, teacherId)),
    changed && afterChange(booking.id, 'move email', () => sendBookingMessages(bookingMovedEmails({
      before, after, student: { name: booking.name }, family: { email: account.email },
    }))),
  ]);
}

async function syncMovedEvent(
  booking: ChangeLesson, account: { email: string | null; phone: string | null },
  after: ReturnType<typeof snapshot>, target: string | null | undefined, teacherId: number | null,
) {
  // A legacy unlinked lesson may already have an unidentifiable event.
  if (!booking.eventId) return;
  const start = after.start;
  // A failed write is flagged at the lesson's new time, which the tutor must enter by hand.
  const moved = { ...booking, start };
  const sa = serviceAccount();
  try {
    if (!target || !sa) throw new Error('lesson calendar unavailable');
    let id = booking.eventId;
    const transferring = booking.calendarId !== target;
    if (transferring) {
      const deleted = await cancelLessonEvent(sa, booking.calendarId ?? '', id);
      if (!deleted.ok) {
        reportCalendarResult(moved, deleted);
        return;
      }
      // Save the replacement address before POST. A lost acknowledgement
      // or process restart can only retry the same Google event id.
      id = randomUUID().replaceAll('-', '');
      const claimed = handle().prepare(`UPDATE bookings_v2 SET calendar_event_id = ?, event_calendar_id = ?,
        event_create_pending = 1 WHERE id = ? AND calendar_event_id = ? AND event_calendar_id IS ?
        AND status = 'confirmed'`).run(id, target, booking.id, booking.eventId, booking.calendarId);
      if (!claimed.changes) return;
    }
    const end = new Date(Date.parse(start) + after.durationMin * 60_000).toISOString();
    const event = bookingEvent({
      ...after, end, name: booking.name, request: booking.request ?? '', level: booking.level ?? '',
      phone: account.phone ?? '', email: account.email,
    }, after.place);
    if (transferring || booking.createPending) {
      try {
        await createLessonEvent(sa, target, { ...event, id });
        handle().prepare('UPDATE bookings_v2 SET event_create_pending = 0 WHERE id = ? AND calendar_event_id = ?').run(booking.id, id);
        return;
      } catch (err) {
        if (!(err instanceof CalendarInsertError && err.status === 409)) throw err;
        // An earlier POST may have succeeded before its response was lost.
      }
    }
    // A prior move may have committed the tutor change before its calendar update succeeded.
    const result = await updateLessonEvent(sa, target, id, {
      ...after, summary: event.summary, description: event.description, location: event.location ?? '',
    });
    if (result.ok && booking.createPending) {
      handle().prepare('UPDATE bookings_v2 SET event_create_pending = 0 WHERE id = ? AND calendar_event_id = ?').run(booking.id, id);
    }
    reportCalendarResult(moved, result);
  } catch (err) {
    flagCalendarFailure(moved, (err as Error).message, teacherId);
    throw err;
  }
}
