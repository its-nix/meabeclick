// Pins the semantics of busyFromIcs against hand-written ICS fixtures, and
// the read-failure recording added alongside it. Never reaches the network —
// fixtures are plain ICS text; fetchTutorBusy's network call is stubbed via
// global.fetch where needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';

// The feed guard resolves hostnames before fetching; these tests must not
// touch DNS, so every name resolves to a public address.
{
  const { calendarNet } = await import('../../../../frontend/lib/server/booking/ical.ts');
  calendarNet.lookup = async () => [{ address: '142.250.74.110', family: 4 }];
}

const TIME_MIN = '2026-01-01T00:00:00.000Z';
const TIME_MAX = '2026-01-31T00:00:00.000Z';

test('a one-off timed event inside the window is busy', async () => {
  const { busyFromIcs } = await import('../../../../frontend/lib/server/booking/ical.ts');
  const ics = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//test//test//EN
BEGIN:VEVENT
UID:oneoff-1@test
DTSTAMP:20260101T000000Z
DTSTART:20260110T100000Z
DTEND:20260110T110000Z
SUMMARY:One-off
END:VEVENT
END:VCALENDAR
`;
  const busy = busyFromIcs(ics, TIME_MIN, TIME_MAX);
  assert.deepEqual(busy, [{ start: '2026-01-10T10:00:00.000Z', end: '2026-01-10T11:00:00.000Z' }]);
});

test('a recurring weekly event is busy on every occurrence in the window', async () => {
  const { busyFromIcs } = await import('../../../../frontend/lib/server/booking/ical.ts');
  const ics = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//test//test//EN
BEGIN:VEVENT
UID:recur-1@test
DTSTAMP:20260101T000000Z
DTSTART:20260105T100000Z
DTEND:20260105T110000Z
RRULE:FREQ=WEEKLY;COUNT=4
SUMMARY:Weekly
END:VEVENT
END:VCALENDAR
`;
  const busy = busyFromIcs(ics, TIME_MIN, TIME_MAX);
  assert.deepEqual(busy.map(b => b.start), [
    '2026-01-05T10:00:00.000Z',
    '2026-01-12T10:00:00.000Z',
    '2026-01-19T10:00:00.000Z',
    '2026-01-26T10:00:00.000Z',
  ]);
});

test('a cancelled instance (EXDATE) is not busy while its siblings still are', async () => {
  const { busyFromIcs } = await import('../../../../frontend/lib/server/booking/ical.ts');
  const ics = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//test//test//EN
BEGIN:VEVENT
UID:recur-2@test
DTSTAMP:20260101T000000Z
DTSTART:20260105T100000Z
DTEND:20260105T110000Z
RRULE:FREQ=WEEKLY;COUNT=4
EXDATE:20260112T100000Z
SUMMARY:Weekly minus one
END:VEVENT
END:VCALENDAR
`;
  const busy = busyFromIcs(ics, TIME_MIN, TIME_MAX);
  const starts = busy.map(b => b.start);
  assert.ok(!starts.includes('2026-01-12T10:00:00.000Z'), 'the cancelled instance must not be busy');
  assert.deepEqual(starts, [
    '2026-01-05T10:00:00.000Z',
    '2026-01-19T10:00:00.000Z',
    '2026-01-26T10:00:00.000Z',
  ]);
});

test('a moved instance (RECURRENCE-ID) is busy at the new time, not the old one', async () => {
  const { busyFromIcs } = await import('../../../../frontend/lib/server/booking/ical.ts');
  const ics = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//test//test//EN
BEGIN:VEVENT
UID:recur-3@test
DTSTAMP:20260101T000000Z
DTSTART:20260105T100000Z
DTEND:20260105T110000Z
RRULE:FREQ=WEEKLY;COUNT=4
SUMMARY:Weekly moved one
END:VEVENT
BEGIN:VEVENT
UID:recur-3@test
DTSTAMP:20260101T000000Z
RECURRENCE-ID:20260112T100000Z
DTSTART:20260112T150000Z
DTEND:20260112T160000Z
SUMMARY:Weekly moved one (moved)
END:VEVENT
END:VCALENDAR
`;
  const busy = busyFromIcs(ics, TIME_MIN, TIME_MAX);
  const starts = busy.map(b => b.start);
  assert.ok(!starts.includes('2026-01-12T10:00:00.000Z'), 'the old slot must be free');
  assert.ok(starts.includes('2026-01-12T15:00:00.000Z'), 'the new slot must be busy');
});

test('an event marked free (TRANSP:TRANSPARENT) is not busy', async () => {
  const { busyFromIcs } = await import('../../../../frontend/lib/server/booking/ical.ts');
  const ics = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//test//test//EN
BEGIN:VEVENT
UID:transparent-1@test
DTSTAMP:20260101T000000Z
DTSTART:20260110T100000Z
DTEND:20260110T110000Z
TRANSP:TRANSPARENT
SUMMARY:Free
END:VEVENT
END:VCALENDAR
`;
  assert.deepEqual(busyFromIcs(ics, TIME_MIN, TIME_MAX), []);
});

test('a cancelled event (STATUS:CANCELLED) is not busy', async () => {
  const { busyFromIcs } = await import('../../../../frontend/lib/server/booking/ical.ts');
  const ics = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//test//test//EN
BEGIN:VEVENT
UID:cancelled-1@test
DTSTAMP:20260101T000000Z
DTSTART:20260110T100000Z
DTEND:20260110T110000Z
STATUS:CANCELLED
SUMMARY:Cancelled
END:VEVENT
END:VCALENDAR
`;
  assert.deepEqual(busyFromIcs(ics, TIME_MIN, TIME_MAX), []);
});

test('an all-day event (DTSTART;VALUE=DATE) is not busy', async () => {
  const { busyFromIcs } = await import('../../../../frontend/lib/server/booking/ical.ts');
  const ics = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//test//test//EN
BEGIN:VEVENT
UID:allday-1@test
DTSTAMP:20260101T000000Z
DTSTART;VALUE=DATE:20260115
DTEND;VALUE=DATE:20260116
SUMMARY:All day
END:VEVENT
END:VCALENDAR
`;
  assert.deepEqual(busyFromIcs(ics, TIME_MIN, TIME_MAX), []);
});

test('an event entirely outside the window is not busy', async () => {
  const { busyFromIcs } = await import('../../../../frontend/lib/server/booking/ical.ts');
  const ics = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//test//test//EN
BEGIN:VEVENT
UID:outside-1@test
DTSTAMP:20260101T000000Z
DTSTART:20260305T100000Z
DTEND:20260305T110000Z
SUMMARY:Outside
END:VEVENT
END:VCALENDAR
`;
  assert.deepEqual(busyFromIcs(ics, TIME_MIN, TIME_MAX), []);
});

test('the same occurrence arriving twice (series + instance) is counted once', async () => {
  const { busyFromIcs } = await import('../../../../frontend/lib/server/booking/ical.ts');
  const ics = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//test//test//EN
BEGIN:VEVENT
UID:recur-4@test
DTSTAMP:20260101T000000Z
DTSTART:20260105T100000Z
DTEND:20260105T110000Z
RRULE:FREQ=WEEKLY;COUNT=4
SUMMARY:Weekly dup
END:VEVENT
BEGIN:VEVENT
UID:recur-4@test
DTSTAMP:20260101T000000Z
RECURRENCE-ID:20260112T100000Z
DTSTART:20260112T100000Z
DTEND:20260112T110000Z
SUMMARY:Weekly dup (unmoved override)
END:VEVENT
END:VCALENDAR
`;
  const busy = busyFromIcs(ics, TIME_MIN, TIME_MAX);
  const jan12 = busy.filter(b => b.start === '2026-01-12T10:00:00.000Z');
  assert.equal(jan12.length, 1, 'the duplicated occurrence must appear exactly once');
  assert.equal(busy.length, 4);
});

// ── Read-failure recording ──────────────────────────────────────────────
// fetchTutorBusy identifies a failing feed only by its tutor and 1-based
// position, never by its URL (the URL is a secret). These fixture URLs are
// not real endpoints; global.fetch is stubbed so no network call is made.

const tutor = (id, name, addresses) => ({ id, name, addresses });

/** Runs fn with the clock moved past the window in which a failed feed is
 *  not asked again (FAILURE_MS in calendar.ts). */
async function afterFailureWindow(fn) {
  const realNow = Date.now;
  Date.now = () => realNow() + 2 * 60 * 1000 + 1000;
  try { return await fn(); } finally { Date.now = realNow; }
}

test('a feed that just failed is not asked again for two minutes, and its failure is logged once', async () => {
  const calendar = await import('../../../../frontend/lib/server/booking/ical.ts');
  const url = 'https://calendar.google.com/calendar/ical/super-secret-token-fff/basic.ics';
  const originalFetch = global.fetch;
  const originalConsoleError = console.error;
  const logged = [];
  let calls = 0;
  console.error = (...args) => { logged.push(args.map(String).join(' ')); };
  global.fetch = async () => { calls++; return { ok: false, status: 503 }; };
  try {
    const first = await calendar.fetchTutorBusy(tutor(3, 'שלישית', [url]), TIME_MIN, TIME_MAX);
    const second = await calendar.fetchTutorBusy(tutor(3, 'שלישית', [url]), TIME_MIN, TIME_MAX);
    assert.equal(calls, 1, 'the second read did not wait on the feed');
    assert.deepEqual([first.failed, second.failed], [1, 1], 'it still counts as failed');
    assert.equal(logged.length, 1, 'logged once, not on every read');
    assert.equal(calendar.calendarSourceIssues().filter(i => i.tutorId === 3).length, 1, 'the dashboard still warns');
    await afterFailureWindow(() => calendar.fetchTutorBusy(tutor(3, 'שלישית', [url]), TIME_MIN, TIME_MAX));
    assert.equal(calls, 2, 'after two minutes it is asked again');
  } finally {
    calendar.clearSourceIssues(3);
    global.fetch = originalFetch;
    console.error = originalConsoleError;
  }
});

test('a feed that throws is recorded by tutor, position and reason, and a later success clears it', async () => {
  const calendar = await import('../../../../frontend/lib/server/booking/ical.ts');
  const secretA = 'https://calendar.google.com/calendar/ical/super-secret-token-aaa/basic.ics';
  const secretB = 'https://calendar.google.com/calendar/ical/super-secret-token-bbb/basic.ics';
  const originalFetch = global.fetch;
  let firstFeedShouldFail = true;
  global.fetch = async (url) => (url === secretA && firstFeedShouldFail
    ? { ok: false, status: 404 }
    : { ok: true, text: async () => 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n' });

  try {
    const read = await calendar.fetchTutorBusy(tutor(2, 'ליאור', [secretA, secretB]), TIME_MIN, TIME_MAX);
    assert.deepEqual({ failed: read.failed, total: read.total }, { failed: 1, total: 2 });
    const [issue, ...rest] = calendar.calendarSourceIssues();
    assert.equal(rest.length, 0);
    assert.deepEqual({ ...issue, at: 'x' }, { tutorId: 2, tutorName: 'ליאור', index: 1, total: 2, at: 'x', reason: 'HTTP 404' });
    assert.ok(typeof issue.at === 'string' && issue.at.length > 0);

    firstFeedShouldFail = false;
    await afterFailureWindow(() => calendar.fetchTutorBusy(tutor(2, 'ליאור', [secretA, secretB]), TIME_MIN, TIME_MAX));
    assert.equal(calendar.calendarSourceIssues().length, 0, 'a recovered feed must stop warning');
  } finally {
    global.fetch = originalFetch;
  }
});

test('a fresh copy of a feed is used even when a slower read of it just failed', async () => {
  // Two reads race on an expired cache: the faster one succeeds and fills
  // it, the slower one fails. The tutor's busy times must still come from
  // the fresh copy — a remembered failure must not hide it for two minutes.
  const calendar = await import('../../../../frontend/lib/server/booking/ical.ts');
  const url = 'https://calendar.google.com/calendar/ical/super-secret-token-ggg/basic.ics';
  const ics = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:race@test\r\nDTSTAMP:20260101T000000Z\r\nDTSTART:20260110T100000Z\r\nDTEND:20260110T110000Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;
  const originalFetch = global.fetch;
  const originalConsoleError = console.error;
  console.error = () => {};
  let calls = 0;
  global.fetch = async () => {
    calls++;
    if (calls === 1) return { ok: true, text: async () => ics };
    await new Promise(r => setTimeout(r, 30));
    return { ok: false, status: 503 };
  };
  try {
    await Promise.all([
      calendar.fetchTutorBusy(tutor(4, 'רביעית', [url]), TIME_MIN, TIME_MAX),
      calendar.fetchTutorBusy(tutor(4, 'רביעית', [url]), TIME_MIN, TIME_MAX),
    ]);
    const after = await calendar.fetchTutorBusy(tutor(4, 'רביעית', [url]), TIME_MIN, TIME_MAX);
    assert.equal(after.failed, 0, 'the cached copy is fresh');
    assert.equal(after.busy.length, 1, "the tutor's busy time is still there");
  } finally {
    calendar.clearSourceIssues(4);
    global.fetch = originalFetch;
    console.error = originalConsoleError;
  }
});

test("one tutor's new addresses clear only that tutor's warnings", async () => {
  const calendar = await import('../../../../frontend/lib/server/booking/ical.ts');
  const url = 'https://calendar.google.com/calendar/ical/super-secret-token-eee/basic.ics';
  const originalFetch = global.fetch;
  global.fetch = async () => ({ ok: false, status: 500 });
  try {
    await calendar.fetchTutorBusy(tutor(1, 'ניקול', [url]), TIME_MIN, TIME_MAX);
    await calendar.fetchTutorBusy(tutor(2, 'ליאור', [url]), TIME_MIN, TIME_MAX);
    assert.deepEqual(calendar.calendarSourceIssues().map(i => i.tutorName), ['ניקול', 'ליאור']);
    calendar.clearSourceIssues(2);
    assert.deepEqual(calendar.calendarSourceIssues().map(i => i.tutorName), ['ניקול']);
  } finally {
    calendar.clearSourceIssues(1);
    global.fetch = originalFetch;
  }
});

test('no fixture URL or secret appears in any surfaced string', async () => {
  const calendar = await import('../../../../frontend/lib/server/booking/ical.ts');
  const secretUrl = 'https://calendar.google.com/calendar/ical/super-secret-token-ccc/basic.ics';
  const secretToken = 'super-secret-token-ccc';

  const originalFetch = global.fetch;
  const originalConsoleError = console.error;
  const logged = [];
  console.error = (...args) => { logged.push(args.map(String).join(' ')); };
  let shouldFail = true;
  global.fetch = async () => (shouldFail ? { ok: false, status: 500 } : { ok: true, text: async () => 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n' });

  try {
    await calendar.fetchTutorBusy(tutor(1, 'ניקול', [secretUrl]), TIME_MIN, TIME_MAX);
    const surfaced = JSON.stringify(calendar.calendarSourceIssues()) + '\n' + logged.join('\n');
    assert.ok(!surfaced.includes(secretUrl), 'the full URL must never be surfaced');
    assert.ok(!surfaced.includes(secretToken), 'no part of the URL may be surfaced');
    assert.ok(!surfaced.includes('calendar.google.com'), 'no host derived from the URL may be surfaced');

    // clean up: let the feed succeed so it doesn't leak state into other tests
    shouldFail = false;
    await afterFailureWindow(() => calendar.fetchTutorBusy(tutor(1, 'ניקול', [secretUrl]), TIME_MIN, TIME_MAX));
    assert.equal(calendar.calendarSourceIssues().length, 0);
  } finally {
    global.fetch = originalFetch;
    console.error = originalConsoleError;
  }
});

/* The leak test above only ever exercises our OWN `HTTP nnn` error, which
   cannot carry a URL. The realistic vector is different: undici rejects with
   a message that embeds the request URL ("request to https://... failed"),
   and that error reaches classifyReadError as an UNCLASSIFIED one — the
   branch that must never echo the raw message. Without this case, replacing
   that branch's fixed string with `message` passes the whole suite. */
test('a fetch rejection carrying the URL still surfaces nothing derived from it', async () => {
  const calendar = await import('../../../../frontend/lib/server/booking/ical.ts');
  const secretUrl = 'https://calendar.google.com/calendar/ical/super-secret-token-ddd/basic.ics';

  const originalFetch = global.fetch;
  const originalConsoleError = console.error;
  const logged = [];
  console.error = (...args) => { logged.push(args.map(String).join(' ')); };
  let shouldFail = true;
  global.fetch = async () => {
    if (shouldFail) throw new Error(`request to ${secretUrl} failed, reason: ECONNREFUSED`);
    return { ok: true, text: async () => 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n' };
  };

  try {
    await calendar.fetchTutorBusy(tutor(1, 'ניקול', [secretUrl]), TIME_MIN, TIME_MAX);
    const surfaced = JSON.stringify(calendar.calendarSourceIssues()) + '\n' + logged.join('\n');
    assert.ok(!surfaced.includes(secretUrl), 'the full URL must never be surfaced');
    assert.ok(!surfaced.includes('super-secret-token-ddd'), 'no token from the URL may be surfaced');
    assert.ok(!surfaced.includes('calendar.google.com'), 'no host derived from the URL may be surfaced');
    assert.ok(!surfaced.includes('ECONNREFUSED'), 'the raw error message must not be echoed');

    shouldFail = false;
    await afterFailureWindow(() => calendar.fetchTutorBusy(tutor(1, 'ניקול', [secretUrl]), TIME_MIN, TIME_MAX));
    assert.equal(calendar.calendarSourceIssues().length, 0);
  } finally {
    global.fetch = originalFetch;
    console.error = originalConsoleError;
  }
});

// ── Tagged availability windows ─────────────────────────────────────────
// An event whose title contains «זמין להוראה» is bookable time, not a
// conflict: readIcs returns it as a window whether Google shows it busy or
// free, and never as busy. Untagged events keep today's rules.

const TAG = 'זמין להוראה';
const ics = (...events) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//test//test//EN\r\n${events.join('')}END:VCALENDAR\r\n`;
const vevent = (lines) => `BEGIN:VEVENT\r\nDTSTAMP:20260101T000000Z\r\n${lines.join('\r\n')}\r\nEND:VEVENT\r\n`;

test('a tagged event marked busy is a window and not busy', async () => {
  const { readIcs } = await import('../../../../frontend/lib/server/booking/ical.ts');
  const read = readIcs(ics(vevent([
    'UID:win-1@test', 'DTSTART:20260110T100000Z', 'DTEND:20260110T120000Z', `SUMMARY:${TAG}`,
  ])), TIME_MIN, TIME_MAX);
  assert.deepEqual(read.windows, [{ start: '2026-01-10T10:00:00.000Z', end: '2026-01-10T12:00:00.000Z' }]);
  assert.deepEqual(read.busy, []);
  assert.equal(read.allDayTagged, 0);
});

test('readIcs reports an opaque tagged event as taggedBusy, and a TRANSPARENT one not', async () => {
  const { readIcs } = await import('../../../../frontend/lib/server/booking/ical.ts');
  const read = readIcs(ics(
    vevent(['UID:tb-1@test', 'DTSTART:20260110T100000Z', 'DTEND:20260110T120000Z', `SUMMARY:${TAG}`]),
    vevent(['UID:tb-2@test', 'DTSTART:20260111T100000Z', 'DTEND:20260111T120000Z', 'TRANSP:TRANSPARENT', `SUMMARY:${TAG}`]),
  ), TIME_MIN, TIME_MAX);
  assert.equal(read.windows.length, 2);
  assert.deepEqual(read.taggedBusy, [{ start: '2026-01-10T10:00:00.000Z', end: '2026-01-10T12:00:00.000Z' }]);
  assert.deepEqual(read.busy, [], 'tagged events are never in busy itself');
});

test('a tagged event marked free is a window', async () => {
  const { readIcs } = await import('../../../../frontend/lib/server/booking/ical.ts');
  const read = readIcs(ics(vevent([
    'UID:win-2@test', 'DTSTART:20260110T100000Z', 'DTEND:20260110T120000Z', 'TRANSP:TRANSPARENT', `SUMMARY:${TAG} - ערב`,
  ])), TIME_MIN, TIME_MAX);
  assert.deepEqual(read.windows, [{ start: '2026-01-10T10:00:00.000Z', end: '2026-01-10T12:00:00.000Z' }]);
  assert.deepEqual(read.busy, []);
});

test('a tagged title whose property carries parameters is still read', async () => {
  // SUMMARY;LANGUAGE=he:… reaches us as { params, val }, not a string.
  const { readIcs } = await import('../../../../frontend/lib/server/booking/ical.ts');
  const read = readIcs(ics(vevent([
    'UID:win-3@test', 'DTSTART:20260110T100000Z', 'DTEND:20260110T120000Z', `SUMMARY;LANGUAGE=he:${TAG}`,
  ])), TIME_MIN, TIME_MAX);
  assert.equal(read.windows.length, 1);
  assert.deepEqual(read.busy, []);
});

test('an untagged free event is still ignored', async () => {
  const { readIcs } = await import('../../../../frontend/lib/server/booking/ical.ts');
  const read = readIcs(ics(vevent([
    'UID:free-1@test', 'DTSTART:20260110T100000Z', 'DTEND:20260110T110000Z', 'TRANSP:TRANSPARENT', 'SUMMARY:Free',
  ])), TIME_MIN, TIME_MAX);
  assert.deepEqual(read, { busy: [], windows: [], taggedBusy: [], allDayTagged: 0, nearMiss: 0 });
});

test('an untagged busy event is busy and not a window', async () => {
  const { readIcs } = await import('../../../../frontend/lib/server/booking/ical.ts');
  const read = readIcs(ics(vevent([
    'UID:busy-1@test', 'DTSTART:20260110T100000Z', 'DTEND:20260110T110000Z', 'SUMMARY:Dentist',
  ])), TIME_MIN, TIME_MAX);
  assert.deepEqual(read.busy, [{ start: '2026-01-10T10:00:00.000Z', end: '2026-01-10T11:00:00.000Z' }]);
  assert.deepEqual(read.windows, []);
});

test('a tagged all-day event is not a window and is counted', async () => {
  const { readIcs } = await import('../../../../frontend/lib/server/booking/ical.ts');
  const read = readIcs(ics(vevent([
    'UID:win-allday@test', 'DTSTART;VALUE=DATE:20260115', 'DTEND;VALUE=DATE:20260116', `SUMMARY:${TAG}`,
  ])), TIME_MIN, TIME_MAX);
  assert.deepEqual(read, { busy: [], windows: [], taggedBusy: [], allDayTagged: 1, nearMiss: 0 });
});

test('a weekly tagged event with one deleted occurrence skips that day only', async () => {
  const { readIcs } = await import('../../../../frontend/lib/server/booking/ical.ts');
  const read = readIcs(ics(vevent([
    'UID:win-rec@test', 'DTSTART:20260105T100000Z', 'DTEND:20260105T120000Z',
    'RRULE:FREQ=WEEKLY;COUNT=4', 'EXDATE:20260112T100000Z', `SUMMARY:${TAG}`,
  ])), TIME_MIN, TIME_MAX);
  assert.deepEqual(read.windows.map(w => w.start), [
    '2026-01-05T10:00:00.000Z',
    '2026-01-19T10:00:00.000Z',
    '2026-01-26T10:00:00.000Z',
  ]);
  assert.deepEqual(read.busy, []);
});

test('a moved tagged occurrence uses its new time', async () => {
  const { readIcs } = await import('../../../../frontend/lib/server/booking/ical.ts');
  const read = readIcs(ics(
    vevent(['UID:win-mv@test', 'DTSTART:20260105T100000Z', 'DTEND:20260105T120000Z', 'RRULE:FREQ=WEEKLY;COUNT=4', `SUMMARY:${TAG}`]),
    vevent(['UID:win-mv@test', 'RECURRENCE-ID:20260112T100000Z', 'DTSTART:20260112T150000Z', 'DTEND:20260112T170000Z', `SUMMARY:${TAG}`]),
  ), TIME_MIN, TIME_MAX);
  const starts = read.windows.map(w => w.start);
  assert.ok(!starts.includes('2026-01-12T10:00:00.000Z'), 'the old slot is no longer a window');
  assert.ok(starts.includes('2026-01-12T15:00:00.000Z'), 'the new slot is');
  assert.equal(starts.length, 4);
  assert.deepEqual(read.busy, []);
});

test('a cancelled tagged event is not a window', async () => {
  const { readIcs } = await import('../../../../frontend/lib/server/booking/ical.ts');
  const read = readIcs(ics(vevent([
    'UID:win-cx@test', 'DTSTART:20260110T100000Z', 'DTEND:20260110T120000Z', 'STATUS:CANCELLED', `SUMMARY:${TAG}`,
  ])), TIME_MIN, TIME_MAX);
  assert.deepEqual(read, { busy: [], windows: [], taggedBusy: [], allDayTagged: 0, nearMiss: 0 });
});

test('a cancelled occurrence of a tagged series is not a window', async () => {
  const { readIcs } = await import('../../../../frontend/lib/server/booking/ical.ts');
  const read = readIcs(ics(
    vevent(['UID:win-cxi@test', 'DTSTART:20260105T100000Z', 'DTEND:20260105T120000Z', 'RRULE:FREQ=WEEKLY;COUNT=3', `SUMMARY:${TAG}`]),
    vevent(['UID:win-cxi@test', 'RECURRENCE-ID:20260112T100000Z', 'DTSTART:20260112T100000Z', 'DTEND:20260112T120000Z', 'STATUS:CANCELLED', `SUMMARY:${TAG}`]),
  ), TIME_MIN, TIME_MAX);
  assert.deepEqual(read.windows.map(w => w.start), ['2026-01-05T10:00:00.000Z', '2026-01-19T10:00:00.000Z']);
});

test('the lesson being moved is excluded from busy, never from windows', async () => {
  const { readIcs } = await import('../../../../frontend/lib/server/booking/ical.ts');
  const text = ics(
    vevent(['UID:lesson-9@google.com', 'DTSTART:20260110T100000Z', 'DTEND:20260110T110000Z', 'SUMMARY:Lesson']),
    vevent(['UID:win-ex@test', 'DTSTART:20260110T090000Z', 'DTEND:20260110T130000Z', `SUMMARY:${TAG}`]),
  );
  const read = readIcs(text, TIME_MIN, TIME_MAX, { eventId: 'lesson-9', start: '2026-01-10T10:00:00.000Z' });
  assert.deepEqual(read.busy, []);
  assert.equal(read.windows.length, 1);
});

test('busyFromIcs returns only the busy side of a feed with windows', async () => {
  const { busyFromIcs } = await import('../../../../frontend/lib/server/booking/ical.ts');
  const text = ics(
    vevent(['UID:b@test', 'DTSTART:20260110T100000Z', 'DTEND:20260110T110000Z', 'SUMMARY:Dentist']),
    vevent(['UID:w@test', 'DTSTART:20260110T090000Z', 'DTEND:20260110T130000Z', `SUMMARY:${TAG}`]),
  );
  assert.deepEqual(busyFromIcs(text, TIME_MIN, TIME_MAX), [{ start: '2026-01-10T10:00:00.000Z', end: '2026-01-10T11:00:00.000Z' }]);
});

test('fetchTutorBusy keeps the windows of a healthy feed when another feed fails', async () => {
  const calendar = await import('../../../../frontend/lib/server/booking/ical.ts');
  const bad = 'https://calendar.google.com/calendar/ical/super-secret-token-hhh/basic.ics';
  const good = 'https://calendar.google.com/calendar/ical/super-secret-token-iii/basic.ics';
  const text = ics(
    vevent(['UID:fw-1@test', 'DTSTART:20260110T090000Z', 'DTEND:20260110T110000Z', `SUMMARY:${TAG}`]),
    vevent(['UID:fw-2@test', 'DTSTART:20260110T110000Z', 'DTEND:20260110T130000Z', `SUMMARY:${TAG}`]),
    vevent(['UID:fw-3@test', 'DTSTART;VALUE=DATE:20260115', 'DTEND;VALUE=DATE:20260116', `SUMMARY:${TAG}`]),
    vevent(['UID:fw-4@test', 'DTSTART:20260111T100000Z', 'DTEND:20260111T110000Z', 'SUMMARY:Dentist']),
  );
  const originalFetch = global.fetch;
  const originalConsoleError = console.error;
  console.error = () => {};
  global.fetch = async (url) => (url === bad ? { ok: false, status: 500 } : { ok: true, text: async () => text });
  try {
    const read = await calendar.fetchTutorBusy(tutor(6, 'שישית', [bad, good]), TIME_MIN, TIME_MAX);
    assert.deepEqual({ failed: read.failed, total: read.total }, { failed: 1, total: 2 });
    assert.deepEqual(read.windows, [{ start: '2026-01-10T09:00:00.000Z', end: '2026-01-10T13:00:00.000Z' }], 'touching windows are merged');
    assert.equal(read.allDayTagged, 1);
    assert.deepEqual(read.busy, [{ start: '2026-01-11T10:00:00.000Z', end: '2026-01-11T11:00:00.000Z' }]);
  } finally {
    calendar.clearSourceIssues(6);
    global.fetch = originalFetch;
    console.error = originalConsoleError;
  }
});

// A moved or retitled instance replaces its occurrence and is classified by
// ITS title, once — never also under the series' title.

test('an untagged series with one instance retitled as available: that time is a window, not busy', async () => {
  const { readIcs } = await import('../../../../frontend/lib/server/booking/ical.ts');
  const read = readIcs(ics(
    vevent(['UID:rt-a@test', 'DTSTART:20260105T100000Z', 'DTEND:20260105T110000Z', 'RRULE:FREQ=WEEKLY;COUNT=4', 'SUMMARY:Dentist']),
    vevent(['UID:rt-a@test', 'RECURRENCE-ID:20260112T100000Z', 'DTSTART:20260112T100000Z', 'DTEND:20260112T110000Z', `SUMMARY:${TAG}`]),
  ), TIME_MIN, TIME_MAX);
  assert.deepEqual(read.windows, [{ start: '2026-01-12T10:00:00.000Z', end: '2026-01-12T11:00:00.000Z' }]);
  assert.deepEqual(read.busy.map(b => b.start), [
    '2026-01-05T10:00:00.000Z', '2026-01-19T10:00:00.000Z', '2026-01-26T10:00:00.000Z',
  ]);
});

test('a tagged series with one instance retitled as busy: that time is busy, not a window', async () => {
  const { readIcs } = await import('../../../../frontend/lib/server/booking/ical.ts');
  const read = readIcs(ics(
    vevent(['UID:rt-b@test', 'DTSTART:20260105T100000Z', 'DTEND:20260105T110000Z', 'RRULE:FREQ=WEEKLY;COUNT=4', `SUMMARY:${TAG}`]),
    vevent(['UID:rt-b@test', 'RECURRENCE-ID:20260112T100000Z', 'DTSTART:20260112T100000Z', 'DTEND:20260112T110000Z', 'SUMMARY:Dentist']),
  ), TIME_MIN, TIME_MAX);
  assert.deepEqual(read.busy, [{ start: '2026-01-12T10:00:00.000Z', end: '2026-01-12T11:00:00.000Z' }]);
  assert.deepEqual(read.windows.map(w => w.start), [
    '2026-01-05T10:00:00.000Z', '2026-01-19T10:00:00.000Z', '2026-01-26T10:00:00.000Z',
  ]);
});

// Intended: an instance is classified by its own transparency, as Google shows it.
test('an untagged busy series with one instance overridden to TRANSPARENT: only that instance is not busy', async () => {
  const { busyFromIcs } = await import('../../../../frontend/lib/server/booking/ical.ts');
  const busy = busyFromIcs(ics(
    vevent(['UID:tr-a@test', 'DTSTART:20260105T100000Z', 'DTEND:20260105T110000Z', 'RRULE:FREQ=WEEKLY;COUNT=4', 'SUMMARY:Dentist']),
    vevent(['UID:tr-a@test', 'RECURRENCE-ID:20260112T100000Z', 'DTSTART:20260112T100000Z', 'DTEND:20260112T110000Z', 'TRANSP:TRANSPARENT', 'SUMMARY:Dentist']),
  ), TIME_MIN, TIME_MAX);
  assert.deepEqual(busy.map(b => b.start), [
    '2026-01-05T10:00:00.000Z', '2026-01-19T10:00:00.000Z', '2026-01-26T10:00:00.000Z',
  ]);
});

// Intended: an instance is classified by its own transparency, as Google shows it.
test('an untagged TRANSPARENT series with one instance overridden to opaque: only that instance is busy', async () => {
  const { busyFromIcs } = await import('../../../../frontend/lib/server/booking/ical.ts');
  const busy = busyFromIcs(ics(
    vevent(['UID:tr-b@test', 'DTSTART:20260105T100000Z', 'DTEND:20260105T110000Z', 'RRULE:FREQ=WEEKLY;COUNT=4', 'TRANSP:TRANSPARENT', 'SUMMARY:Reminder']),
    vevent(['UID:tr-b@test', 'RECURRENCE-ID:20260112T100000Z', 'DTSTART:20260112T100000Z', 'DTEND:20260112T110000Z', 'TRANSP:OPAQUE', 'SUMMARY:Reminder']),
  ), TIME_MIN, TIME_MAX);
  assert.deepEqual(busy, [{ start: '2026-01-12T10:00:00.000Z', end: '2026-01-12T11:00:00.000Z' }]);
});

test('a tagged all-day instance of a series is counted once', async () => {
  // All-day expansion lands on local midnight, so the series date and the
  // override's key only line up in UTC; pin it for this test.
  const { readIcs } = await import('../../../../frontend/lib/server/booking/ical.ts');
  const realTz = process.env.TZ;
  process.env.TZ = 'UTC';
  let read;
  try {
    read = readIcs(ics(
    vevent(['UID:rt-d@test', 'DTSTART;VALUE=DATE:20260105', 'DTEND;VALUE=DATE:20260106', 'RRULE:FREQ=WEEKLY;COUNT=2', `SUMMARY:${TAG}`]),
    vevent(['UID:rt-d@test', 'RECURRENCE-ID;VALUE=DATE:20260112', 'DTSTART;VALUE=DATE:20260113', 'DTEND;VALUE=DATE:20260114', `SUMMARY:${TAG}`]),
  ), TIME_MIN, TIME_MAX);
  } finally {
    if (realTz === undefined) delete process.env.TZ; else process.env.TZ = realTz;
  }
  assert.deepEqual({ busy: read.busy, windows: read.windows }, { busy: [], windows: [] });
  assert.equal(read.allDayTagged, 2, 'the Jan 5 occurrence and the moved Jan 13 instance, each once');
});

test('a feed that ships each occurrence as its own instance still reads (public-feed shape)', async () => {
  const { readIcs } = await import('../../../../frontend/lib/server/booking/ical.ts');
  const read = readIcs(ics(
    vevent(['UID:pub@test', 'DTSTART:20260105T100000Z', 'DTEND:20260105T110000Z', `SUMMARY:${TAG}`]),
    vevent(['UID:pub@test', 'RECURRENCE-ID:20260112T100000Z', 'DTSTART:20260112T100000Z', 'DTEND:20260112T110000Z', `SUMMARY:${TAG}`]),
    vevent(['UID:pub@test', 'RECURRENCE-ID:20260119T100000Z', 'DTSTART:20260119T100000Z', 'DTEND:20260119T110000Z', 'SUMMARY:Dentist']),
  ), TIME_MIN, TIME_MAX);
  assert.deepEqual(read.windows.map(w => w.start), ['2026-01-05T10:00:00.000Z', '2026-01-12T10:00:00.000Z']);
  assert.deepEqual(read.busy.map(b => b.start), ['2026-01-19T10:00:00.000Z']);
});

// Near misses: titles that look like an attempt at the tag but are not a
// window. Counted for the dashboard preview only; they keep their busy rules.

test('timed events that look like the tag but are not it are counted as near misses', async () => {
  const { readIcs } = await import('../../../../frontend/lib/server/booking/ical.ts');
  const read = readIcs(ics(
    vevent(['UID:nm-1@test', 'DTSTART:20260110T090000Z', 'DTEND:20260110T110000Z', 'SUMMARY:זמין להוראא']),
    vevent(['UID:nm-2@test', 'DTSTART:20260111T090000Z', 'DTEND:20260111T110000Z', 'SUMMARY:זמין']),
    vevent(['UID:nm-3@test', 'DTSTART:20260112T090000Z', 'DTEND:20260112T110000Z', 'SUMMARY:פנוי להוראה']),
    vevent(['UID:nm-4@test', 'DTSTART:20260113T090000Z', 'DTEND:20260113T110000Z', `SUMMARY:לא ${TAG}`]),
  ), TIME_MIN, TIME_MAX);
  assert.equal(read.nearMiss, 4);
  assert.deepEqual(read.windows, [], 'none of them is a window');
  assert.equal(read.busy.length, 4, 'and they keep their busy rules');
});

test('real windows, other events, all-day, cancelled and out-of-range events are not near misses', async () => {
  const { readIcs } = await import('../../../../frontend/lib/server/booking/ical.ts');
  const read = readIcs(ics(
    vevent(['UID:nm-ok-1@test', 'DTSTART:20260110T090000Z', 'DTEND:20260110T110000Z', `SUMMARY:${TAG} - ערב`]),
    vevent(['UID:nm-ok-2@test', 'DTSTART:20260111T090000Z', 'DTEND:20260111T110000Z', 'SUMMARY:Dentist']),
    vevent(['UID:nm-ok-3@test', 'DTSTART;VALUE=DATE:20260115', 'DTEND;VALUE=DATE:20260116', 'SUMMARY:זמין']),
    vevent(['UID:nm-ok-4@test', 'DTSTART:20260112T090000Z', 'DTEND:20260112T110000Z', 'STATUS:CANCELLED', 'SUMMARY:זמין להוראא']),
    vevent(['UID:nm-ok-5@test', 'DTSTART:20260301T090000Z', 'DTEND:20260301T110000Z', 'SUMMARY:זמין להוראא']),
    vevent(['UID:nm-ok-6@test', 'DTSTART:20251201T090000Z', 'DTEND:20251201T110000Z', 'SUMMARY:זמין להוראא']),
  ), TIME_MIN, TIME_MAX);
  assert.equal(read.nearMiss, 0);
});

test('a near-miss series counts each occurrence in range once', async () => {
  const { readIcs } = await import('../../../../frontend/lib/server/booking/ical.ts');
  const read = readIcs(ics(vevent([
    'UID:nm-series@test', 'DTSTART:20260105T100000Z', 'DTEND:20260105T110000Z', 'RRULE:FREQ=WEEKLY;COUNT=3', 'SUMMARY:זמין להוראא',
  ])), TIME_MIN, TIME_MAX);
  assert.equal(read.nearMiss, 3);
});

test('fetchTutorBusy adds up near misses across feeds', async () => {
  const calendar = await import('../../../../frontend/lib/server/booking/ical.ts');
  const a = 'https://calendar.google.com/calendar/ical/super-secret-token-nm-a/basic.ics';
  const b = 'https://calendar.google.com/calendar/ical/super-secret-token-nm-b/basic.ics';
  const texts = {
    [a]: ics(vevent(['UID:nmf-1@test', 'DTSTART:20260110T090000Z', 'DTEND:20260110T110000Z', 'SUMMARY:זמין להוראא'])),
    [b]: ics(
      vevent(['UID:nmf-2@test', 'DTSTART:20260111T090000Z', 'DTEND:20260111T110000Z', `SUMMARY:לא ${TAG}`]),
      vevent(['UID:nmf-3@test', 'DTSTART:20260112T090000Z', 'DTEND:20260112T110000Z', `SUMMARY:${TAG}`]),
    ),
  };
  const originalFetch = global.fetch;
  global.fetch = async (url) => ({ ok: true, text: async () => texts[url] });
  try {
    const read = await calendar.fetchTutorBusy(tutor(7, 'שביעית', [a, b]), TIME_MIN, TIME_MAX);
    assert.equal(read.nearMiss, 2);
    assert.equal(read.windows.length, 1);
  } finally {
    calendar.clearSourceIssues(7);
    global.fetch = originalFetch;
  }
});
