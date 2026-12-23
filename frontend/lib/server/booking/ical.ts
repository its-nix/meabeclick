/**
 * Busy-time source for the booking page.
 *
 * A private iCal address is a secret URL Google generates per calendar, so the
 * server can read the real calendar without anyone's calendar becoming public.
 * Google can take hours to publish a change there, so a calendar also shared
 * with the service account is read from Google itself (google-calendar.ts).
 *
 * Each tutor has their own addresses (teachers.busy_ics, migration 029; see
 * tutor-settings.ts). A failing feed is identified by its tutor and position,
 * never by its address.
 */
import ical from 'node-ical';
import { lookup as dnsLookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { isAvailabilityTitle, isNearMissTitle } from '../../shared/availability-tag.ts';
import { mergeWindows } from './windows.ts';
import { calendarIdOf, googleEvents, type GoogleEvent } from './google-calendar.ts';
import type { BusyInterval } from './slots.ts';

const MS_DAY = 86400000;

export type { BusyInterval };

export type CalendarOccurrence = { eventId: string; start: string };

interface IcalEvent {
  uid?: string;
  type?: string;
  status?: string;
  /** The title: a string, or { val, params } when the line carries parameters (SUMMARY;LANGUAGE=he:…). */
  summary?: string | { val?: unknown };
  datetype?: string;
  transparency?: string;
  start?: Date & { dateOnly?: boolean };
  end?: Date;
  recurrenceid?: Date;
  rrule?: { between: (after: Date, before: Date, inc: boolean) => Date[] };
  exdate?: Record<string, unknown>;
  recurrences?: Record<string, IcalEvent & { status?: string; start: Date; end: Date }>;
}

/** All-day entries (birthdays, "vacation") would otherwise block whole teaching days. */
const isAllDay = (ev: IcalEvent): boolean =>
  ev.datetype === 'date' || (!!ev.start && !ev.start.dateOnly === false && ev.datetype === 'date');

function occurrencesInRange(ev: IcalEvent, from: Date, to: Date): { start: Date; end: Date; recurrenceId?: Date }[] {
  const out: { start: Date; end: Date; recurrenceId?: Date }[] = [];
  const durationMs = (ev.end?.getTime?.() ?? 0) - (ev.start?.getTime?.() ?? 0);

  if (!ev.rrule) {
    if (ev.start && ev.end && ev.end > from && ev.start < to) {
      out.push({ start: ev.start, end: ev.end, recurrenceId: ev.recurrenceid });
    }
    return out;
  }

  // Recurring: expand, then apply this calendar's cancellations and moved instances.
  const excluded = new Set(Object.keys(ev.exdate || {}));
  const overrides = ev.recurrences || {};

  for (const date of ev.rrule.between(new Date(from.getTime() - MS_DAY), to, true)) {
    const key = date.toISOString().slice(0, 10);
    const override = overrides[key] || Object.entries(overrides)
      .find(([k]) => k.slice(0, 10) === key)?.[1];

    // A moved, retitled or cancelled instance replaces this occurrence. It is
    // not emitted here: readIcs reads every ev.recurrences entry itself, under
    // the instance's OWN title, so emitting it too would classify it twice
    // (under the series' title as well) and could make one time both busy
    // and a window.
    if (override) continue;
    if ([...excluded].some(x => x.slice(0, 10) === key)) continue;

    const end = new Date(date.getTime() + durationMs);
    if (end > from && date < to) out.push({ start: date, end });
  }
  return out;
}

/** Not an event at all, or one that no longer happens: neither busy time nor a window. */
const notAnEvent = (ev: IcalEvent | null | undefined): boolean =>
  !ev || ev.type !== 'VEVENT' || ev.status === 'CANCELLED';

/** Marked "free" in Google. */
const isFree = (ev: IcalEvent): boolean => ev.transparency === 'TRANSPARENT';

const titleOf = (ev: IcalEvent): string | undefined => {
  const s = ev.summary;
  if (typeof s === 'string') return s;
  return typeof s?.val === 'string' ? s.val : undefined;
};

/**
 * What one feed says: when the tutor is busy, when they have said they are
 * available to teach, and how many tagged all-day events were left out.
 * `nearMiss` counts timed events in range whose title looks like an attempt
 * at the tag (see isNearMissTitle) but is not one: for the dashboard preview
 * only, never for booking.
 */
export type IcsRead = {
  busy: BusyInterval[]; windows: BusyInterval[];
  /** Timed tagged events that are opaque (busy) in Google: not busy for a calendar-mode tutor, still busy for an hours-mode one. */
  taggedBusy: BusyInterval[];
  allDayTagged: number; nearMiss: number;
};

/**
 * Parsed ICS text → busy intervals and availability windows inside [timeMin, timeMax].
 *
 * An event whose title carries the availability tag is a window, busy or free
 * in Google alike, and for a calendar-mode tutor is never busy time: it is the
 * tutor saying "book me here". An hours-mode tutor is unchanged from before
 * the tag existed: such an event that is opaque still blocks them, so it is
 * also reported in `taggedBusy` for toTutorCalendar to use in hours mode only. Only timed events count — a tagged all-day event is not a window
 * (it names no hours) and is counted in allDayTagged so the dashboard can
 * tell the tutor why it was ignored. Everything untagged keeps the busy rules:
 * all-day and "free" events are not conflicts.
 *
 * Two feed shapes have to work. A private feed keeps RRULE and needs expanding.
 * Google's *public* feed instead ships every occurrence as its own VEVENT sharing
 * one UID — and node-ical keys its result by UID, so those instances live in
 * ev.recurrences and are invisible unless read separately.
 *
 * `except` (the lesson being moved) applies to busy only: a lesson is never
 * a window.
 */
export function readIcs(icsText: string, timeMin: string, timeMax: string, except?: CalendarOccurrence): IcsRead {
  const parsed = ical.sync.parseICS(icsText) as Record<string, IcalEvent>;
  const { from, to, route, read } = collector(timeMin, timeMax, except);

  for (const ev of Object.values(parsed)) {
    if (notAnEvent(ev)) continue;

    // Each booked lesson has its own Google event. A cached feed can show an
    // earlier time after a move, but the UID of a standalone event is stable.
    if (except && ev.uid === except.eventId + '@google.com'
      && !ev.rrule && !ev.recurrenceid && !Object.keys(ev.recurrences ?? {}).length) continue;

    for (const o of occurrencesInRange(ev, from, to)) route(ev, ev.uid, o);

    for (const inst of Object.values(ev.recurrences || {})) {
      if (notAnEvent(inst) || !inst.start || !inst.end) continue;
      route(inst, inst.uid ?? ev.uid, { start: inst.start, end: inst.end, recurrenceId: inst.recurrenceid });
    }
  }
  return read();
}

/** The same rules over events read from Google itself (see google-calendar.ts). */
function readGoogle(events: GoogleEvent[], timeMin: string, timeMax: string, except?: CalendarOccurrence): IcsRead {
  const { route, read } = collector(timeMin, timeMax, except);
  for (const e of events) {
    if (e.status === 'cancelled') continue;
    const start = e.start?.dateTime ?? e.start?.date, end = e.end?.dateTime ?? e.end?.date;
    if (!start || !end) continue;
    if (except && e.iCalUID === except.eventId + '@google.com' && !e.recurringEventId) continue;
    const original = e.originalStartTime?.dateTime;
    route({ summary: e.summary, transparency: e.transparency?.toUpperCase(), datetype: e.start?.date ? 'date' : 'date-time' },
      e.iCalUID, { start: new Date(start), end: new Date(end), recurrenceId: original ? new Date(original) : undefined });
  }
  return read();
}

/** Sorts one feed's events into busy times and windows, each time once. */
function collector(timeMin: string, timeMax: string, except?: CalendarOccurrence) {
  const from = new Date(timeMin), to = new Date(timeMax);
  const busy: BusyInterval[] = [];
  const windows: BusyInterval[] = [];
  const taggedBusy: BusyInterval[] = [];
  let allDayTagged = 0;
  let nearMiss = 0;
  const seenBusy = new Set<string>();   // one occurrence can arrive both as the base event and as an instance
  const seenWindow = new Set<string>();
  const seenTaggedBusy = new Set<string>();
  const seenNearMiss = new Set<string>();
  const pushBusy = (start: Date, end: Date, uid?: string, recurrenceId?: Date) => {
    // Filter before deduplication: another event may occupy exactly the same interval.
    if (except && uid === except.eventId + '@google.com'
      && +(recurrenceId ?? start) === Date.parse(except.start)) return;
    if (!(end > from && start < to)) return;
    const key = `${start.toISOString()}|${end.toISOString()}`;
    if (seenBusy.has(key)) return;
    seenBusy.add(key);
    busy.push({ start: start.toISOString(), end: end.toISOString() });
  };
  const pushWindow = (start: Date, end: Date) => {
    if (!(end > from && start < to)) return;
    const key = `${start.toISOString()}|${end.toISOString()}`;
    if (seenWindow.has(key)) return;
    seenWindow.add(key);
    windows.push({ start: start.toISOString(), end: end.toISOString() });
  };
  const pushTaggedBusy = (start: Date, end: Date) => {
    if (!(end > from && start < to)) return;
    const key = `${start.toISOString()}|${end.toISOString()}`;
    if (seenTaggedBusy.has(key)) return;
    seenTaggedBusy.add(key);
    taggedBusy.push({ start: start.toISOString(), end: end.toISOString() });
  };

  const countNearMiss = (start: Date, end: Date) => {
    if (!(end > from && start < to)) return;
    const key = `${start.toISOString()}|${end.toISOString()}`;
    if (seenNearMiss.has(key)) return;
    seenNearMiss.add(key);
    nearMiss++;
  };

  // One event (or one instance): a window, a counted all-day, a busy time, or nothing.
  const route = (ev: IcalEvent, uid: string | undefined, o: { start: Date; end: Date; recurrenceId?: Date }) => {
    if (isAvailabilityTitle(titleOf(ev))) {
      if (ev.datetype === 'date') { if (o.end > from && o.start < to) allDayTagged++; }
      else {
        pushWindow(o.start, o.end);
        if (!isFree(ev)) pushTaggedBusy(o.start, o.end);
      }
      return;
    }
    if (ev.datetype !== 'date' && isNearMissTitle(titleOf(ev))) countNearMiss(o.start, o.end);
    if (ev.datetype === 'date' || isFree(ev)) return;   // all-day: not a teaching conflict
    pushBusy(o.start, o.end, uid, o.recurrenceId);
  };

  return { from, to, route, read: (): IcsRead => ({ busy, windows, taggedBusy, allDayTagged, nearMiss }) };
}

/** The busy side of a feed (see readIcs). */
export function busyFromIcs(icsText: string, timeMin: string, timeMax: string, except?: CalendarOccurrence): BusyInterval[] {
  return readIcs(icsText, timeMin, timeMax, except).busy;
}

/* A year of expanded occurrences is around a megabyte; re-downloading and
   re-parsing it on every page load would make the booking page crawl.
   Decision: 5 minutes is the accepted staleness window. In plain terms —
   an event created or cancelled in Google can take up to 5 minutes, plus
   Google's own iCal-publishing lag (typically longer, and outside our
   control), before it changes the slots this server offers. That is why
   double-booking is prevented by the booking *write* path (readBookings /
   the booking table), not by this calendar read — the calendar can be
   briefly stale, but the write path always knows about every booking made
   through this site the instant it happens. */
const CACHE_MS = 5 * 60 * 1000;
const cache = new Map<string, { at: number; text: string }>();  // url → { at, text }

/* A feed that just failed is not asked again for FAILURE_MS. Every booking
   submit reads its candidates' feeds, and a feed that hangs would otherwise
   cost each of them up to the 15s timeout. Its dashboard warning stays
   meanwhile, and the failure is logged once, not on every read. */
const FAILURE_MS = 2 * 60 * 1000;
const recentFailure = new Map<string, { at: number; reason: string }>();  // url → last failure

/** A read skipped because the feed failed moments ago: the failure that
 *  was already recorded and logged, not a new one. */
class RememberedFailure extends Error {
  at: number;
  reason: string;
  constructor(f: { at: number; reason: string }) {
    super('failed moments ago');
    this.at = f.at;
    this.reason = f.reason;
  }
}

/* A tutor types these addresses into the dashboard, so the server must not
   trust them: fetching is the one place this app makes a request to a place
   a user chose. Left open, an address like http://169.254.169.254/ or
   https://localhost:3000/... makes the server read its own network for
   whoever can save a tutor's settings. */

/** Every range a calendar feed can never legitimately live in. */
const FORBIDDEN = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16],            // link-local, including the cloud metadata address
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) FORBIDDEN.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [
  ['::', 128], ['::1', 128],
  ['fc00::', 7],                  // unique local
  ['fe80::', 10], ['fec0::', 10], // link-local, deprecated site-local
  ['ff00::', 8], ['2001:db8::', 32],
] as const) FORBIDDEN.addSubnet(net, bits, 'ipv6');

/** True when an address must never be fetched: loopback, private (RFC 1918 and
 *  unique-local), link-local, the metadata range, multicast, reserved, or an
 *  IPv6 form that wraps one of those. Anything that is not an IP is refused. */
export function isForbiddenAddress(address: string): boolean {
  const bare = address.replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  const family = isIP(bare);
  if (!family) return true;
  if (family === 4) return FORBIDDEN.check(bare, 'ipv4');
  // IPv4 wrapped in IPv6 (::ffff:a.b.c.d, ::ffff:7f00:1, NAT64 64:ff9b::/96):
  // judge the address inside, not the wrapper.
  const wrapped = /^(?:::ffff:(?:0:)?|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/i.exec(bare);
  if (wrapped) return isForbiddenAddress(wrapped[1]);
  const hex = /^(?:::ffff:(?:0:)?|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(bare);
  if (hex) {
    const hi = parseInt(hex[1], 16), lo = parseInt(hex[2], 16);
    return isForbiddenAddress(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
  }
  return FORBIDDEN.check(bare, 'ipv6');
}

/** Resolution is injectable so the tests need no network. */
export const calendarNet = {
  lookup: (host: string) => dnsLookup(host, { all: true }),
  /** One limit over a whole feed read: DNS checks, redirects and the body. */
  timeoutMs: 15000,
};

/** Test-only escape hatch: the integration harness serves feeds from
 *  http://127.0.0.1. Never set in a deployment. */
const allowPrivateFeeds = () => process.env.CALENDAR_ALLOW_PRIVATE_FEEDS === '1';

/** Throws unless `url` is an https address whose host resolves only to public
 *  addresses. Messages are fixed words: the URL is a secret. */
export async function assertPublicFeed(url: string): Promise<void> {
  if (allowPrivateFeeds()) return;
  let u: URL;
  try { u = new URL(url); } catch { throw new Error('blocked address'); }
  if (u.protocol !== 'https:' || u.username || u.password) throw new Error('blocked address');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host)) {
    if (isForbiddenAddress(host)) throw new Error('blocked address');
    return;
  }
  let found: { address: string }[];
  try { found = await calendarNet.lookup(host); } catch { throw new Error('blocked address'); }
  if (!found.length || found.some(a => isForbiddenAddress(a.address))) throw new Error('blocked address');
}

const MAX_FEED_BYTES = 10 * 1024 * 1024;
const MAX_REDIRECTS = 3;

/** The body as text, never more than MAX_FEED_BYTES of it. */
async function boundedText(r: Response): Promise<string> {
  const declared = Number(r.headers?.get?.('content-length'));
  if (declared > MAX_FEED_BYTES) throw new Error('too large');
  const reader = r.body?.getReader?.();
  if (!reader) {
    const text = await r.text();
    if (text.length > MAX_FEED_BYTES) throw new Error('too large');
    return text;
  }
  const decoder = new TextDecoder();
  let text = '', total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_FEED_BYTES) { await reader.cancel().catch(() => {}); throw new Error('too large'); }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

/** Settles with `work`, or fails when the deadline passes first. Used for the
 *  DNS check, which `fetch`'s own signal does not cover. */
function beforeDeadline<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const expire = () => reject(new Error('timeout'));
    if (signal.aborted) return expire();
    signal.addEventListener('abort', expire, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', expire));
  });
}

/** One feed fetched safely: public https only, re-checked on every redirect
 *  hop, with one time limit over the DNS checks, the redirects and the body,
 *  and a size cap. */
async function fetchFeed(url: string): Promise<string> {
  // A real timer, cleared when the read ends: AbortSignal.timeout() does not keep
  // the process alive, so a stalled lookup could otherwise never be timed out.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('timeout')), calendarNet.timeoutMs);
  const { signal } = controller;
  try {
    let current = url;
    for (let hop = 0; ; hop++) {
      await beforeDeadline(assertPublicFeed(current), signal);
      const r = await fetch(current, { signal, redirect: 'manual' });
      if (r.status >= 300 && r.status < 400 && r.headers?.get?.('location')) {
        if (hop >= MAX_REDIRECTS) throw new Error('too many redirects');
        current = new URL(r.headers.get('location')!, current).toString();
        continue;
      }
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await boundedText(r);
    }
  } finally {
    clearTimeout(timer);
  }
}

async function calendarText(url: string): Promise<string> {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.text;
  /* After the cache, not before: a fresh copy — say, from a faster read that
     raced a slower failing one — is always used over a remembered failure. */
  const recent = recentFailure.get(url);
  if (recent && Date.now() - recent.at < FAILURE_MS) throw new RememberedFailure(recent);

  const text = await fetchFeed(url);
  // A web page (say, the calendar's own address) parses as an empty calendar.
  if (!text.includes('BEGIN:VCALENDAR')) throw new Error('parse error');
  cache.set(url, { at: Date.now(), text });
  return text;
}

/**
 * A feed is identified only by its 1-based position among the configured
 * feeds — never by its URL, which is a secret. This turns any error into
 * one of a short whitelist of safe words, so nothing derived from the URL
 * (hostname, path, query) can ever leak into a log line, an API response,
 * or the dashboard.
 */
function classifyReadError(err: unknown): string {
  const e = err as { name?: unknown; message?: unknown } | null | undefined;
  const name = typeof e?.name === 'string' ? e.name : '';
  const message = typeof e?.message === 'string' ? e.message : String(err ?? '');

  if (name === 'TimeoutError' || /timeout|aborted/i.test(message)) return 'timeout';

  if (message === 'blocked address' || message === 'too large' || message === 'too many redirects') return message;

  const httpMatch = /^HTTP (\d{3})$/.exec(message);
  if (httpMatch) return `HTTP ${httpMatch[1]}`;

  if (name === 'SyntaxError' || /pars(e|ing)/i.test(message)) return 'parse error';

  // Unclassified: deliberately never echo the raw error, which could carry
  // request details (host, path) derived from the secret URL.
  return 'שגיאת קריאה';
}

/** Whose feeds these are. The name is for the dashboard's warning; the
 *  addresses are secrets and never leave this module. */
export interface BusySource { id: number; name: string; addresses: string[] }

export type CalendarSourceIssue = {
  tutorId: number; tutorName: string;
  /** 1-based position among that tutor's addresses, and how many they have. */
  index: number; total: number;
  at: string; reason: string;
};

/** Last read failure per feed, keyed `${tutorId}:${position}`. Cleared the
 *  next time that same feed reads successfully, so a recovered calendar
 *  stops warning. */
const sourceIssues = new Map<string, CalendarSourceIssue>();

/** Read-failure state for the tutor dashboard («היומן השני של ליאור»),
 *  never by URL. */
export function calendarSourceIssues(): CalendarSourceIssue[] {
  return [...sourceIssues.values()].sort((a, b) => a.tutorId - b.tutorId || a.index - b.index);
}

/** A tutor's addresses were replaced: what was wrong with the old ones is moot. */
export function clearSourceIssues(tutorId: number): void {
  for (const [key, issue] of sourceIssues) if (issue.tutorId === tutorId) sourceIssues.delete(key);
}

/** One tutor's busy times and availability windows from their own feeds. A
 *  feed that fails is skipped — it contributes nothing, and the fail-open it
 *  leaves is the one the booking page then warns about — and recorded (see
 *  calendarSourceIssues), never silently dropped. The windows of the feeds
 *  that did read are still returned: what to do when `failed > 0` (a tutor
 *  whose hours come from the calendar is closed rather than guessed at) is
 *  the caller's decision. */
export async function fetchTutorBusy(
  tutor: BusySource, timeMin: string, timeMax: string, except?: CalendarOccurrence,
): Promise<{ busy: BusyInterval[]; windows: BusyInterval[]; taggedBusy: BusyInterval[]; allDayTagged: number; nearMiss: number; failed: number; total: number }> {
  const urls = tutor.addresses;
  let failed = 0;
  const empty: IcsRead = { busy: [], windows: [], taggedBusy: [], allDayTagged: 0, nearMiss: 0 };
  const all = await Promise.all(urls.map(async (url, i): Promise<IcsRead> => {
    const key = `${tutor.id}:${i}`;
    const issue = (at: number, reason: string) => sourceIssues.set(key, {
      tutorId: tutor.id, tutorName: tutor.name, index: i + 1, total: urls.length,
      at: new Date(at).toISOString(), reason,
    });
    try {
      const id = calendarIdOf(url);
      const events = id ? await googleEvents(id, timeMin, timeMax, calendarNet.timeoutMs) : null;
      const read = events ? readGoogle(events, timeMin, timeMax, except)
        : readIcs(await calendarText(url), timeMin, timeMax, except);
      recentFailure.delete(url);
      sourceIssues.delete(key);
      return read;
    } catch (err) {
      if (err instanceof RememberedFailure) {
        if (!sourceIssues.has(key)) issue(err.at, err.reason);
        failed++;
        return empty;
      }
      const reason = classifyReadError(err);
      recentFailure.set(url, { at: Date.now(), reason });
      issue(Date.now(), reason);
      failed++;
      console.error(`[calendar] ${tutor.name}: יומן ${i + 1} מתוך ${urls.length} — קריאה נכשלה: ${reason}`);
      return empty;
    }
  }));
  return {
    busy: all.flatMap(r => r.busy),
    windows: mergeWindows(all.flatMap(r => r.windows)),
    taggedBusy: all.flatMap(r => r.taggedBusy),
    allDayTagged: all.reduce((n, r) => n + r.allDayTagged, 0),
    nearMiss: all.reduce((n, r) => n + r.nearMiss, 0),
    failed,
    total: urls.length,
  };
}
