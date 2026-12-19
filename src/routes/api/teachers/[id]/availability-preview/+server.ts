/**
 * What families would see this week from a tutor's calendar: the free
 * ranges over the booking window, with what was ignored. Read only, owner
 * only, and never an address: the answer is times and counts.
 */
import { json } from '$server/runtime-responses.ts';
import { ownerDenied } from '$server/auth.ts';
import { fetchTutorBusy } from '$server/calendar.ts';
import { getTeacher, readBookingsFor } from '$server/entities.ts';
import { previewOf } from '$server/availability-preview.ts';
import { buildBookingWindow } from '$server/tutor-slots.ts';
import { toTutorCalendar, tutorDay } from '$server/tutor-day.ts';
import { busyAddresses } from '$server/tutor-settings.ts';
import type { RequestHandler } from '$server/runtime-responses.ts';

export const GET: RequestHandler = async (event) => {
  const denied = ownerDenied(event);
  if (denied) return denied;
  const id = Number(event.params.id);
  const teacher = Number.isInteger(id) && id > 0 ? getTeacher(id) : null;
  if (!teacher) return json({ error: 'לא מצאנו את המורה ברשימה. רעננו את הדף.' }, { status: 404 });

  const headers = { 'Cache-Control': 'no-store' };
  const { days, timeMin, timeMax } = buildBookingWindow();
  /* The window always has days; the null case only satisfies the types. */
  if (!timeMin || !timeMax) return json(previewOf([], { hours: {}, windows: null, calendar: [], bookings: [] }, { failed: 0, windows: [], allDayTagged: 0, nearMiss: 0 }), { headers });

  const read = await fetchTutorBusy({ id: teacher.id, name: teacher.name, addresses: busyAddresses(teacher) }, timeMin, timeMax);
  const day = tutorDay(teacher, toTutorCalendar(teacher, read), readBookingsFor(teacher.id, timeMin, timeMax));
  return json(previewOf(days, day, read), { headers });
};
