/**
 * Direct port of server/app.mjs's `GET /api/calendar-failures`.
 */
import { json } from '$server/runtime-responses.ts';
import { ownerDenied } from '$server/auth.ts';
import { listUnresolvedCalendarFailures } from '$server/db.ts';
import { calendarSourceIssues } from '$server/calendar.ts';
import { getTeacher } from '$server/entities.ts';
import type { RequestHandler } from '$server/runtime-responses.ts';

export const GET: RequestHandler = async (event) => {
  const denied = ownerDenied(event);
  if (denied) return denied;
  // `failures` is calendar *write* failures (a booking saved here that
  // couldn't be pushed to the calendar) — unchanged, existing banner.
  // `sourceIssues` is calendar *read* failures (a feed the availability
  // check couldn't read) — new. `calendarMode` is the tutor's current mode:
  // an hours-mode tutor may be offered busy hours as free, a calendar-mode
  // tutor is offered nothing (fail closed), so the dashboard words them
  // differently.
  const sourceIssues = calendarSourceIssues().map(i => ({
    // A tutor no longer on file gets the milder wording, as hours mode does.
    ...i, calendarMode: getTeacher(i.tutorId)?.availability_source === 'calendar',
  }));
  return json({ failures: listUnresolvedCalendarFailures(), sourceIssues });
};
