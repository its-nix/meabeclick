// A calendar the service account may read in full is read from Google itself,
// not from its slow private iCal address. Google is stubbed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';

const calendar = await import('../../../../frontend/lib/server/booking/ical.ts');
const { calendarNet } = calendar;

const TIME_MIN = '2026-01-01T00:00:00.000Z', TIME_MAX = '2026-02-01T00:00:00.000Z';
const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const feed = id => `https://calendar.google.com/calendar/ical/${encodeURIComponent(id)}/private-abc/basic.ics`;
const EMPTY = 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n';
const ICS = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:old@test\r\nDTSTAMP:20260101T000000Z\r\nSUMMARY:זמין להוראה\r\nDTSTART:20260105T100000Z\r\nDTEND:20260105T110000Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;

const at = (d, h) => ({ dateTime: `2026-01-${d}T${h}:00:00Z` });
const ev = (summary, start, end, more = {}) => ({ status: 'confirmed', summary, start, end, ...more });

let n = 0;
/** Reads one feed with Google answering `pages` (or a status) for its calendar. */
async function read(pages, { except, ics = ICS, account = true } = {}) {
  const id = `t${++n}@example.com`, seen = [];
  const saved = { fetch: global.fetch, lookup: calendarNet.lookup, error: console.error,
    email: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL, key: process.env.GOOGLE_SERVICE_ACCOUNT_KEY };
  if (account) { process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL = 'robot@example.com'; process.env.GOOGLE_SERVICE_ACCOUNT_KEY = privateKey; }
  calendarNet.lookup = async () => [{ address: '142.250.74.110' }];
  console.error = () => {};
  global.fetch = async url => {
    const u = new URL(url);
    seen.push(u.hostname);
    if (u.hostname === 'oauth2.googleapis.com') return new Response(JSON.stringify({ access_token: 'tok' }));
    if (u.hostname === 'www.googleapis.com') {
      assert.equal(u.pathname, `/calendar/v3/calendars/${encodeURIComponent(id)}/events`);
      if (typeof pages === 'number') return new Response('no', { status: pages });
      return new Response(JSON.stringify(pages[Number(u.searchParams.get('pageToken') ?? 0)]));
    }
    return new Response(ics);
  };
  try {
    const r = await calendar.fetchTutorBusy({ id: 1000 + n, name: 'מורה', addresses: [feed(id)] }, TIME_MIN, TIME_MAX, except);
    return { ...r, seen };
  } finally {
    global.fetch = saved.fetch; calendarNet.lookup = saved.lookup; console.error = saved.error;
    for (const [name, value] of [['GOOGLE_SERVICE_ACCOUNT_EMAIL', saved.email], ['GOOGLE_SERVICE_ACCOUNT_KEY', saved.key]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
}

test('a fully shared calendar is read from Google, every page, with the same rules as the feed', async () => {
  const r = await read([
    { accessRole: 'writer', nextPageToken: '1', items: [
      ev('זמינה להוראה', at('10', '10'), at('10', '12')),
      ev('רופא', at('11', '10'), at('11', '11')),
      ev('חופשה', { date: '2026-01-12' }, { date: '2026-01-13' }),
      ev('תזכורת', at('13', '10'), at('13', '11'), { transparency: 'transparent' }),
    ] },
    { accessRole: 'writer', items: [
      ev('זמין להוראה', { date: '2026-01-14' }, { date: '2026-01-15' }),
      { status: 'cancelled' },
      ev('פגישה', at('16', '10'), at('16', '11')),
    ] },
  ]);
  assert.deepEqual(r.windows, [{ start: '2026-01-10T10:00:00.000Z', end: '2026-01-10T12:00:00.000Z' }]);
  assert.deepEqual(r.busy.map(b => b.start), ['2026-01-11T10:00:00.000Z', '2026-01-16T10:00:00.000Z']);
  assert.equal(r.allDayTagged, 1);
  assert.equal(r.failed, 0);
  assert.ok(!r.seen.includes('calendar.google.com'), 'the old feed is not mixed in');
});

test('the lesson being moved is not busy', async () => {
  const items = [ev('שיעור', at('20', '10'), at('20', '11'), { iCalUID: 'abc@google.com' })];
  const r = await read([{ accessRole: 'owner', items }], { except: { eventId: 'abc', start: '2026-01-20T10:00:00.000Z' } });
  assert.deepEqual(r.busy, []);
});

for (const [name, pages] of [
  ['shared for free/busy only', [{ accessRole: 'freeBusyReader', items: [ev(undefined, at('10', '10'), at('10', '11'))] }]],
  ['not shared', 404],
]) test(`a calendar ${name} is read from its feed`, async () => {
  const r = await read(pages);
  assert.deepEqual(r.windows, [{ start: '2026-01-05T10:00:00.000Z', end: '2026-01-05T11:00:00.000Z' }]);
  assert.deepEqual(r.busy, []);
  assert.equal(r.failed, 0);
});

test('without a service account only the feed is read', async () => {
  const r = await read(404, { account: false, ics: EMPTY });
  assert.deepEqual(r.seen, ['calendar.google.com']);
});
