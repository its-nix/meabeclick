// A tutor's calendar addresses are checked when they are saved, with the same
// test every read makes, so a bad address is refused at once and nothing is
// half-saved. DNS is stubbed: no test here touches the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './../route-aliases.mjs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DB_PATH = join(mkdtempSync(join(tmpdir(), 'calendar-save-')), 'test.sqlite');
process.env.SESSION_SECRET = 'calendar-save-test-secret';
delete process.env.CALENDAR_ALLOW_PRIVATE_FEEDS;

const route = await import('../../src/routes/api/teachers/[id]/+server.ts');
const { calendarNet } = await import('../../src/lib/server/calendar.ts');
const { listTeachers, getTeacher } = await import('../../src/lib/server/entities.ts');
const { parseBusyAddresses } = await import('../../src/lib/server/tutor-settings.ts');

const TUTOR = listTeachers()[1].id;
const PUBLIC = 'https://calendar.google.com/calendar/ical/x/private-y/basic.ics';
calendarNet.lookup = async host => (host === 'internal.example'
  ? [{ address: '10.0.0.7', family: 4 }]
  : [{ address: '142.250.74.110', family: 4 }]);

const save = busyIcs => route.PATCH({
  params: { id: String(TUTOR) },
  locals: { tutor: { role: 'owner' } },
  request: new Request('http://localhost/api/teachers/x', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ busyIcs }),
  }),
});

test('a public https calendar address is saved', async () => {
  const response = await save(PUBLIC);
  assert.equal(response.status, 200);
  assert.equal(getTeacher(TUTOR).busy_ics, PUBLIC);
});

test('an address that points at the server\'s own network is refused, and the old list stays', async () => {
  for (const bad of [
    'https://internal.example/feed.ics',
    'https://169.254.169.254/latest/meta-data',
    'https://127.0.0.1/feed.ics',
    `${PUBLIC}\nhttps://[::1]/feed.ics`,
  ]) {
    const response = await save(bad);
    assert.equal(response.status, 400, bad);
    assert.equal(getTeacher(TUTOR).busy_ics, PUBLIC, 'nothing is half-saved');
  }
});

test('addresses with a password, too many of them, or a huge one are refused', () => {
  assert.equal(parseBusyAddresses('https://user:pass@calendar.google.com/x.ics'), null);
  assert.equal(parseBusyAddresses(Array.from({ length: 11 }, (_, i) => `https://a.example/${i}.ics`).join('\n')), null);
  assert.equal(parseBusyAddresses(`https://a.example/${'x'.repeat(2100)}`), null);
  assert.equal(parseBusyAddresses(Array.from({ length: 10 }, (_, i) => `https://a.example/${i}.ics`).join('\n')).length, 10);
});
