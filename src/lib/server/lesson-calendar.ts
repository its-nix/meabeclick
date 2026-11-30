/**
 * The calendar robot writes a lesson into a tutor's lesson calendar.
 *
 * Moved out of /api/book so the write can be tested with Google faked, and
 * so the calendar is a parameter: each tutor has their own (migration 029),
 * and there is no global one to fall back to.
 */
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';

export interface ServiceAccount { email: string; privateKey: string }

/**
 * Service-account credentials.
 *
 * Preferred: GOOGLE_SERVICE_ACCOUNT_KEY_FILE, the path to the JSON Google
 * gives you. A PEM cannot survive a round trip through an env file —
 * systemd's EnvironmentFile eats the backslashes, so "\n" arrives as "n"
 * and the key no longer decodes. Reading the file keeps the newlines
 * intact. Read on every booking, so a key swapped in place is used at once.
 */
export function serviceAccount(): ServiceAccount | null {
  const file = process.env.GOOGLE_SERVICE_ACCOUNT_KEY_FILE;
  if (file) {
    try {
      const j = JSON.parse(readFileSync(file, 'utf8'));
      if (j.client_email && j.private_key) {
        return { email: j.client_email, privateKey: j.private_key };
      }
      console.error('[book] key file is missing client_email/private_key');
    } catch (err) {
      console.error('[book] cannot read key file:', (err as Error).message);
    }
    return null;
  }

  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_KEY;
  if (!email || !raw) return null;

  const privateKey = raw.replace(/\\n/g, '\n');
  if (!privateKey.includes('\n')) {
    console.error('[book] private key has no line breaks — set GOOGLE_SERVICE_ACCOUNT_KEY_FILE instead');
    return null;
  }
  return { email, privateKey };
}

function b64url(str: string): string {
  return Buffer.from(str).toString('base64url');
}

function buildJWT(email: string, privateKey: string): string {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = b64url(
    JSON.stringify({
      iss: email,
      scope: 'https://www.googleapis.com/auth/calendar.events',
      aud: 'https://oauth2.googleapis.com/token',
      exp: now + 3600,
      iat: now,
    }),
  );
  const data = `${header}.${payload}`;
  const sign = crypto.createSign('RSA-SHA256');
  sign.update(data);
  const signature = sign.sign(privateKey, 'base64url');
  return `${data}.${signature}`;
}

/** The robot's sign-in. Exported for the daily ops health check, which
 *  proves the key still works without writing anything. */
export async function getAccessToken(sa: ServiceAccount, fetchImpl: typeof fetch = fetch): Promise<string> {
  const r = await fetchImpl('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: buildJWT(sa.email, sa.privateKey),
    }),
  });

  /* Read as text first — Google doesn't always return JSON (a plain
     "Forbidden." body has been seen here). Parsing straight to JSON on a
     non-OK response crashed with an opaque "Unexpected token" instead of
     the actual reason the token request failed. */
  const raw = await r.text();
  if (!r.ok) throw new Error(`Token error ${r.status}: ${raw.slice(0, 300)}`);

  let data: { access_token?: string };
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error(`Token response was not JSON: ${raw.slice(0, 300)}`);
  }
  return data.access_token ?? '';
}

export class CalendarInsertError extends Error {
  readonly status: number;
  constructor(status: number, body: string) {
    super(`Calendar error ${status}: ${body.slice(0, 300)}`);
    this.status = status;
  }
}

/** Writes the event into `calendarId` and returns it. Throws with Google's
 *  answer on any failure, for the caller to flag (flagCalendarFailure). */
export async function insertLessonEvent(
  sa: ServiceAccount, calendarId: string, event: unknown, fetchImpl: typeof fetch = fetch,
): Promise<{ id: string }> {
  const url = eventUrl(calendarId);
  const token = await getAccessToken(sa, fetchImpl);
  const r = await fetchImpl(
    url,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(event),
    },
  );
  if (!r.ok) {
    const errBody = await r.text();
    throw new CalendarInsertError(r.status, errBody);
  }
  return await r.json();
}

const TZ = 'Asia/Jerusalem';
function eventUrl(calendarId: string, eventId?: string): string {
  if (!calendarId || calendarId === '.' || calendarId === '..') throw new Error('Invalid calendar ID');
  if (eventId === '.' || eventId === '..') throw new Error('Invalid event ID');
  return `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events${eventId ? `/${encodeURIComponent(eventId)}` : ''}`;
}

/**
 * Writes the lesson and returns the id Google gave it, for the caller to keep
 * in bookings_v2.calendar_event_id (migration 056) so a later cancel or move
 * can find the event. Throws like insertLessonEvent, for the booking route
 * to flag; an answer with no id counts as a failure, since a lesson whose
 * event cannot be found again is the legacy case this id exists to end.
 */
export async function createLessonEvent(
  sa: ServiceAccount, calendarId: string, event: unknown, fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const created = await insertLessonEvent(sa, calendarId, event, fetchImpl);
  if (!created?.id) throw new Error('Calendar error: Google answered with no event id');
  return created.id;
}

/** What a change to the calendar reports. Never thrown: a cancelled or moved
 *  lesson must not be undone because the calendar was out of reach, and a
 *  booking from before migration 056 has no event id to act on at all. */
export type LessonEventResult =
  | { ok: true }
  | { ok: false; reason: 'no-event-id' | 'no-service-account' | 'not-found' }
  | { ok: false; reason: 'failed'; detail: string };

export interface LessonEventPatch {
  start: string; // ISO
  durationMin: number;
  /** Optional: only what changed with the move (a new tutor's room, say). */
  summary?: string;
  description?: string;
  location?: string;
}

/** Shared by update and cancel: the guards, one signed-in call, and Google's
 *  answer turned into a result. */
async function changeLessonEvent(
  sa: ServiceAccount | null, calendarId: string, calendarEventId: string | null | undefined,
  method: 'PATCH' | 'DELETE', body: unknown, fetchImpl: typeof fetch, creationPending = false,
): Promise<LessonEventResult> {
  if (!calendarEventId) return { ok: false, reason: 'no-event-id' };
  if (!sa) return { ok: false, reason: 'no-service-account' };
  try {
    const url = eventUrl(calendarId, calendarEventId);
    const token = await getAccessToken(sa, fetchImpl);
    const r = await fetchImpl(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (r.ok) return { ok: true };
    // An event DELETE has no sync token. A 410 means already deleted.
    // A 404 can also mean access to the calendar was lost.
    if (method === 'DELETE' && r.status === 410) return { ok: true };
    if (method === 'DELETE' && r.status === 404 && creationPending) {
      // A pending ID may never have been inserted. Confirm this identity can
      // still see and edit the calendar before discarding the local reference.
      const access = await fetchImpl(eventUrl(calendarId) + '?maxResults=1&fields=accessRole', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (access.ok) {
        const { accessRole } = await access.json();
        if (accessRole === 'writer' || accessRole === 'owner') return { ok: true };
      }
    }
    if (method === 'PATCH' && (r.status === 404 || r.status === 410)) return { ok: false, reason: 'not-found' };
    throw new Error(`Calendar error ${r.status}: ${(await r.text()).slice(0, 300)}`);
  } catch (err) {
    return { ok: false, reason: 'failed', detail: err instanceof Error ? err.message : 'Calendar request failed' };
  }
}

/** Moves an existing lesson event to a new time (and, if given, a new title,
 *  description or place). The event stays in the same calendar: when the
 *  tutor changes, cancel it there and create a new one in theirs. */
export function updateLessonEvent(
  sa: ServiceAccount | null, calendarId: string, calendarEventId: string | null | undefined,
  patch: LessonEventPatch, fetchImpl: typeof fetch = fetch,
): Promise<LessonEventResult> {
  if (!calendarEventId) return Promise.resolve({ ok: false, reason: 'no-event-id' });
  const { start, durationMin, summary, description, location } = patch;
  const startMs = new Date(start).getTime();
  const end = new Date(startMs + durationMin * 60_000);
  if (!Number.isFinite(end.getTime()) || durationMin <= 0) {
    return Promise.resolve({ ok: false, reason: 'failed', detail: 'invalid start or duration' });
  }
  return changeLessonEvent(sa, calendarId, calendarEventId, 'PATCH', {
    ...(summary === undefined ? {} : { summary }),
    ...(description === undefined ? {} : { description }),
    ...(location === undefined ? {} : { location }),
    start: { dateTime: new Date(startMs).toISOString(), timeZone: TZ },
    end: { dateTime: end.toISOString(), timeZone: TZ },
  }, fetchImpl);
}

/** Removes a cancelled lesson from the tutor's calendar. */
export function cancelLessonEvent(
  sa: ServiceAccount | null, calendarId: string, calendarEventId: string | null | undefined,
  fetchImpl: typeof fetch = fetch, creationPending = false,
): Promise<LessonEventResult> {
  return changeLessonEvent(sa, calendarId, calendarEventId, 'DELETE', undefined, fetchImpl, creationPending);
}
