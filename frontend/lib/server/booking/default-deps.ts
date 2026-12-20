import { database } from '../db.ts';
import { connectedDriveApi } from '../drive/api.ts';
import { driveConfig } from '../drive/connection.ts';
import { gmailMailer } from '../mail.ts';
import { masterTree } from '../master.ts';
import { createLessonEvent, serviceAccount } from './calendar-write.ts';
import { defaultReadCalendar } from './availability.ts';
import { createBookingHandlers, type BookingHandlers } from './handlers.ts';

let handlers: BookingHandlers | null = null;

/** The booking handlers wired to the real database, calendars, Drive and mail. Built on first use. */
export function bookingHandlers(): BookingHandlers {
  if (handlers) return handlers;
  const siteUrl = process.env.SITE_URL?.trim();
  if (!siteUrl) throw new Error('SITE_URL is not set');
  const db = database();
  const now = () => new Date();
  const config = driveConfig();
  const sa = serviceAccount();
  // Google Calendar runs after the answer, but a hung request would still hold a worker: give up after 15 s.
  const calendarFetch: typeof fetch = (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(15_000) });
  handlers = createBookingHandlers({
    db, now, siteUrl, master: masterTree(), readCalendar: defaultReadCalendar, mailer: gmailMailer(),
    drive: () => connectedDriveApi({ db, config, now }),
    // The family's answer does not wait for Drive moves, the calendar or the emails.
    defer: job => { void job(); },
    calendar: sa ? { insert: (calendarId, event) => createLessonEvent(sa, calendarId, event, calendarFetch) } : null,
  });
  return handlers;
}
