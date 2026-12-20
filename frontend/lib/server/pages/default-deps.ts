/** The page handlers wired to the real database, master tree, clock and the lesson calendar. Built on first use. */
import { cancelLessonEvent, createLessonEvent, serviceAccount } from '../booking/calendar-write.ts';
import { database } from '../db.ts';
import { masterTree } from '../master.ts';
import { createPageHandlers, type PageHandlers } from './handlers.ts';

let handlers: PageHandlers | null = null;

export function pageHandlers(): PageHandlers {
  if (handlers) return handlers;
  const siteUrl = process.env.SITE_URL?.trim();
  if (!siteUrl) throw new Error('SITE_URL is not set');
  const sa = serviceAccount();
  // As in booking: a hung Google request gives up after 15 s.
  const calendarFetch: typeof fetch = (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(15_000) });
  handlers = createPageHandlers({
    db: database(), master: masterTree(), now: () => new Date(), siteUrl,
    calendar: sa ? { insert: (calendarId, event) => createLessonEvent(sa, calendarId, event, calendarFetch) } : null,
    calendarCancel: sa
      ? async (calendarId, eventId) => {
        const r = await cancelLessonEvent(sa, calendarId, eventId, calendarFetch);
        if (!r.ok) throw new Error(r.reason === 'failed' ? r.detail : r.reason);
      }
      : null,
  });
  return handlers;
}
