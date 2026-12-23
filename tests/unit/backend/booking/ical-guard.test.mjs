// Calendar feed addresses are typed by a tutor, so fetching them must not be
// a way to read the server's own network. No test here touches the network:
// DNS and fetch are both stubbed.
import { test } from 'node:test';
import assert from 'node:assert/strict';

delete process.env.CALENDAR_ALLOW_PRIVATE_FEEDS;
const calendar = await import('../../../../frontend/lib/server/booking/ical.ts');
const { isForbiddenAddress, assertPublicFeed, calendarNet } = calendar;

const TIME_MIN = '2026-01-01T00:00:00.000Z';
const TIME_MAX = '2026-01-31T00:00:00.000Z';
const ICS = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n';

test('addresses that must never be fetched are classified as forbidden', () => {
  for (const ip of [
    '127.0.0.1', '127.8.8.8', '0.0.0.0', '10.0.0.5', '172.16.0.1', '172.31.255.255', '192.168.1.1',
    '169.254.169.254', '100.64.0.1', '224.0.0.1', '255.255.255.255',
    '::1', '::', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'ff02::1',
    '::ffff:127.0.0.1', '::ffff:10.0.0.1', '::ffff:7f00:1', '::ffff:a9fe:a9fe', '64:ff9b::a00:1',
    '[::1]', 'not-an-ip', '',
  ]) assert.equal(isForbiddenAddress(ip), true, ip);
});

test('public addresses are allowed', () => {
  for (const ip of ['8.8.8.8', '142.250.74.110', '172.15.0.1', '172.32.0.1', '2607:f8b0:4004:c07::71', '::ffff:8.8.8.8'])
    assert.equal(isForbiddenAddress(ip), false, ip);
});

test('only https addresses on public hosts pass', async () => {
  const original = calendarNet.lookup;
  calendarNet.lookup = async host => host === 'rebind.example' ? [{ address: '8.8.8.8' }, { address: '10.0.0.1' }]
    : host === 'metadata.example' ? [{ address: '169.254.169.254' }]
    : host === 'gone.example' ? Promise.reject(new Error('ENOTFOUND'))
    : [{ address: '142.250.74.110' }];
  try {
    await assertPublicFeed('https://calendar.google.com/calendar/ical/x/basic.ics');
    for (const url of [
      'http://calendar.google.com/x.ics', 'ftp://calendar.google.com/x.ics', 'file:///etc/passwd',
      'https://127.0.0.1/x.ics', 'https://[::1]/x.ics', 'https://169.254.169.254/latest/meta-data/',
      'https://2130706433/x.ics', 'https://0x7f.1/x.ics',
      'https://rebind.example/x.ics', 'https://metadata.example/x.ics', 'https://gone.example/x.ics',
      'https://user:pw@calendar.google.com/x.ics', 'nonsense',
    ]) await assert.rejects(() => assertPublicFeed(url), /blocked address/, url);
  } finally { calendarNet.lookup = original; }
});

const tutor = (id, addresses) => ({ id, name: 'מורה', addresses });

async function readFeed(url, fetchStub) {
  const originalFetch = global.fetch, originalLookup = calendarNet.lookup, originalError = console.error;
  global.fetch = fetchStub;
  calendarNet.lookup = async host => host === 'internal.example' ? [{ address: '10.1.2.3' }] : [{ address: '142.250.74.110' }];
  console.error = () => {};
  const id = Math.floor(Math.random() * 1e6);
  try {
    const r = await calendar.fetchTutorBusy(tutor(id, [url]), TIME_MIN, TIME_MAX);
    return { failed: r.failed, reason: calendar.calendarSourceIssues().find(i => i.tutorId === id)?.reason };
  } finally {
    global.fetch = originalFetch; calendarNet.lookup = originalLookup; console.error = originalError;
    calendar.clearSourceIssues(id);
  }
}

test('a blocked feed is never fetched and is reported by a fixed word', async () => {
  let calls = 0;
  const stub = async () => { calls++; return { ok: true, status: 200, text: async () => ICS }; };
  for (const url of ['http://calendar.google.com/a.ics', 'https://internal.example/b.ics', 'https://169.254.169.254/c.ics']) {
    const r = await readFeed(url, stub);
    assert.deepEqual(r, { failed: 1, reason: 'blocked address' }, url);
  }
  assert.equal(calls, 0);
});

test('a redirect to a private address is refused before it is followed', async () => {
  const seen = [];
  const stub = async (url, init) => {
    seen.push([String(url), init.redirect]);
    return { ok: false, status: 302, headers: new Headers({ location: 'https://internal.example/steal' }) };
  };
  const r = await readFeed('https://calendar.google.com/redirect-a.ics', stub);
  assert.deepEqual(r, { failed: 1, reason: 'blocked address' });
  assert.deepEqual(seen, [['https://calendar.google.com/redirect-a.ics', 'manual']]);
});

test('a public redirect is followed, a redirect loop is not', async () => {
  const ok = await readFeed('https://calendar.google.com/hop1.ics', async url =>
    String(url).endsWith('/hop1.ics')
      ? { ok: false, status: 301, headers: new Headers({ location: '/hop2.ics' }) }
      : { ok: true, status: 200, text: async () => ICS });
  assert.equal(ok.failed, 0);
  const loop = await readFeed('https://calendar.google.com/loop.ics', async () =>
    ({ ok: false, status: 302, headers: new Headers({ location: '/loop.ics' }) }));
  assert.deepEqual(loop, { failed: 1, reason: 'too many redirects' });
});

test('a feed larger than the cap is refused, declared or streamed', async () => {
  const declared = await readFeed('https://calendar.google.com/big-a.ics', async () =>
    ({ ok: true, status: 200, headers: new Headers({ 'content-length': String(50 * 1024 * 1024) }), text: async () => ICS }));
  assert.deepEqual(declared, { failed: 1, reason: 'too large' });
  const chunk = new Uint8Array(1024 * 1024);
  let sent = 0, cancelled = false;
  const body = new ReadableStream({
    pull(c) { if (++sent > 40) c.close(); else c.enqueue(chunk); },
    cancel() { cancelled = true; },
  });
  const streamed = await readFeed('https://calendar.google.com/big-b.ics', async () => ({ ok: true, status: 200, headers: new Headers(), body }));
  assert.deepEqual(streamed, { failed: 1, reason: 'too large' });
  assert.ok(cancelled && sent < 40, 'the download was stopped, not read to the end');
});

test('an address that answers with a web page is a failed feed, not an empty calendar', async () => {
  const r = await readFeed('https://calendar.google.com/calendar/u/0', async () =>
    ({ ok: true, status: 200, text: async () => '<!doctype html><title>Google Calendar</title>' }));
  assert.deepEqual(r, { failed: 1, reason: 'parse error' });
});

test('a normal feed still reads', async () => {
  const r = await readFeed('https://calendar.google.com/ok.ics', async () => ({ ok: true, status: 200, text: async () => ICS }));
  assert.deepEqual(r, { failed: 0, reason: undefined });
});

test('a resolver that never answers cannot hold a feed read past the time limit', async () => {
  const originalLookup = calendarNet.lookup, originalTimeout = calendarNet.timeoutMs, originalError = console.error;
  calendarNet.lookup = () => new Promise(() => {});
  calendarNet.timeoutMs = 50;
  console.error = () => {};
  const id = Math.floor(Math.random() * 1e6);
  try {
    const started = Date.now();
    const r = await calendar.fetchTutorBusy(tutor(id, ['https://calendar.google.com/stalled.ics']), TIME_MIN, TIME_MAX);
    assert.ok(Date.now() - started < 2000, 'gave up soon after the limit');
    assert.equal(r.failed, 1);
    assert.equal(calendar.calendarSourceIssues().find(i => i.tutorId === id)?.reason, 'timeout');
  } finally {
    calendarNet.lookup = originalLookup; calendarNet.timeoutMs = originalTimeout; console.error = originalError;
    calendar.clearSourceIssues(id);
  }
});
