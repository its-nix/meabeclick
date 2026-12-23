/**
 * A tutor's calendar read from Google itself, for the calendars they shared
 * with the service account with "see all event details". Their private iCal
 * address can lag behind the calendar by hours; this does not.
 */
import { getAccessToken, serviceAccount } from './calendar-write.ts';

export interface GoogleEvent {
  status?: string;
  summary?: string;
  iCalUID?: string;
  transparency?: string;
  recurringEventId?: string;
  originalStartTime?: { dateTime?: string };
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
}

/** The calendar a Google iCal address belongs to, or null for any other address. */
export function calendarIdOf(address: string): string | null {
  try {
    const u = new URL(address);
    const m = /^\/calendar\/ical\/([^/]+)\/[^/]+\/basic\.ics$/.exec(u.pathname);
    return u.hostname === 'calendar.google.com' && m ? decodeURIComponent(m[1]) : null;
  } catch { return null; }
}

let token: { key: string; value: string; until: number } | null = null;

/** Every event in range, or null when this calendar cannot be read in full
 *  (no service account, not shared, free/busy only, or Google failed): the
 *  caller then reads the iCal address. */
export async function googleEvents(calendarId: string, timeMin: string, timeMax: string, timeoutMs: number): Promise<GoogleEvent[] | null> {
  const sa = serviceAccount();
  if (!sa) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const timed: typeof fetch = (url, init) => fetch(url, { ...init, signal: controller.signal });
  try {
    const key = sa.email + sa.privateKey;
    if (!token || token.key !== key || token.until < Date.now()) {
      token = { key, value: await getAccessToken(sa, timed), until: Date.now() + 50 * 60_000 };
    }
    const events: GoogleEvent[] = [];
    let pageToken = '';
    do {
      const query = new URLSearchParams({ timeMin, timeMax, singleEvents: 'true', maxResults: '2500', ...(pageToken && { pageToken }) });
      const r = await timed(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events?${query}`,
        { headers: { authorization: `Bearer ${token.value}` } });
      if (!r.ok) return null;
      const page = await r.json() as { accessRole?: string; items?: GoogleEvent[]; nextPageToken?: string };
      if (!['reader', 'writer', 'owner'].includes(page.accessRole ?? '')) return null;
      events.push(...page.items ?? []);
      pageToken = page.nextPageToken ?? '';
    } while (pageToken);
    return events;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
