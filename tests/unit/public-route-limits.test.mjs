import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../route-aliases.mjs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DB_PATH = join(mkdtempSync(join(tmpdir(), 'public-limits-')), 'test.sqlite');
process.env.SESSION_SECRET = 'public-limits-test-secret';
process.env.ADMIN_PASSWORD = 'correct horse battery staple';
process.env.SITE_URL = 'https://example.test';

const login = await import('../../src/routes/api/login/+server.ts');
const book = await import('../../src/routes/api/book/+server.ts');
const availability = await import('../../src/routes/api/availability/+server.ts');
const { resetLoginLimits, allowLoginAttempt } = await import('../../src/lib/server/login-rate-limit.ts');
const { allowBooking, allowAvailabilityRead, resetBookingLimits } = await import('../../src/lib/server/booking-rate-limit.ts');
const { handle } = await import('../../src/lib/server/db.ts');
const { createAccount } = await import('../../src/lib/server/entities.ts');
const { holdBooking, openHoldCount, MAX_OPEN_HOLDS_PER_ACCOUNT } = await import('../../src/lib/server/pending-bookings.ts');

const post = body => new Request('http://localhost/api/x', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const cookieJar = () => ({ set(name, value, options) { this.last = { name, value, options }; }, delete() {} });

/* ── /api/login ── */

test('login: the sixth attempt from one address in a burst is turned away with 429, even if parallel', async () => {
  resetLoginLimits();
  const attempt = (password, client = '198.51.100.9') =>
    login.POST({ request: post({ password }), cookies: cookieJar(), url: new URL('https://example.test/api/login'), getClientAddress: () => client });
  const burst = await Promise.all(Array.from({ length: 8 }, () => attempt('wrong')));
  const statuses = burst.map(r => r.status).sort();
  assert.deepEqual(statuses, [401, 401, 401, 401, 401, 429, 429, 429]);
  const blocked = burst.find(r => r.status === 429);
  assert.equal(blocked.headers.get('Retry-After'), '900');
  assert.match((await blocked.json()).error, /יותר מדי פעמים/);

  const right = await attempt('correct horse battery staple');
  assert.equal(right.status, 429, 'a blocked address cannot log in even with the right password');
  assert.equal((await attempt('correct horse battery staple', '198.51.100.10')).status, 200, 'another address can');
});

test('login: a wrong password takes a beat to answer, a right one sets a 7-day cookie and is not counted against the limit', async () => {
  resetLoginLimits();
  const url = new URL('https://example.test/api/login');
  const started = Date.now();
  const wrong = await login.POST({ request: post({ password: 'nope' }), cookies: cookieJar(), url, getClientAddress: () => '198.51.100.20' });
  assert.equal(wrong.status, 401);
  assert.ok(Date.now() - started >= 700, 'failure delay');

  for (let i = 0; i < 12; i++) {
    const cookies = cookieJar();
    const ok = await login.POST({ request: post({ password: 'correct horse battery staple' }), cookies, url, getClientAddress: () => '198.51.100.21' });
    assert.equal(ok.status, 200);
    assert.equal(cookies.last.options.maxAge, 7 * 24 * 60 * 60);
  }
});

/* ── /api/book ── */

const goodBody = {
  name: 'נוגה', phone: '0501234567', level: 'כיתה ח', email: 'noga@example.test',
  start: '2027-11-01T10:00:00+02:00', end: '2027-11-01T11:30:00+02:00', durationMin: 90,
};
const bookWith = (overrides, client = '203.0.113.5') =>
  book.POST({ request: post({ ...goodBody, ...overrides }), cookies: cookieJar(), locals: {}, getClientAddress: () => client });

test('book: fields must be strings of a sane length, before anyone is enrolled', async () => {
  resetBookingLimits();
  const accountsBefore = handle().prepare('SELECT COUNT(*) AS n FROM accounts').get().n;
  for (const overrides of [
    { phone: 501234567 },                  // a number used to throw inside the email, after enrolment
    { phone: ['0501234567'] },
    { phone: '0'.repeat(31) },
    { name: 'א'.repeat(101) },
    { name: { first: 'x' } },
    { level: 'כ'.repeat(61) },
    { level: 8 },
    { subject: 'מ'.repeat(61) },
    { subject: ['מתמטיקה'] },              // an array must not be turned into text and pass
    { subject: { x: 1 } },
    { start: 20271101 },
  ]) {
    const response = await bookWith(overrides);
    assert.equal(response.status, 400, JSON.stringify(overrides));
  }
  assert.equal((await bookWith({ email: ['a@example.test'] })).status, 400);
  assert.equal(handle().prepare('SELECT COUNT(*) AS n FROM accounts').get().n, accountsBefore);
});

test('book: over the per-address or per-email limit is a 429 before anything is looked up', async () => {
  resetBookingLimits();
  for (let i = 0; i < 10; i++) allowBooking('203.0.113.6', 'noga@example.test');
  const response = await bookWith({}, '203.0.113.99');
  assert.equal(response.status, 429);
  assert.match((await response.json()).error, /הרבה בקשות/);
  assert.ok(response.headers.get('Retry-After'));
});

test('book: a signed-in tutor booking for a family is not rate limited', async () => {
  resetBookingLimits();
  for (let i = 0; i < 10; i++) allowBooking('203.0.113.7', 'noga@example.test');
  const response = await book.POST({
    request: post({ ...goodBody, phone: 5 }), cookies: cookieJar(), getClientAddress: () => '203.0.113.7',
    locals: { tutor: { teacherId: 1, role: 'owner' } },
  });
  assert.equal(response.status, 400, 'got past the limit to the field check');
});

test('holds: the sixth distinct unconfirmed booking from a family is refused, and an expired hold frees a place', async () => {
  resetBookingLimits();
  const email = 'holds@example.test';
  const account = createAccount({ name: 'מחזיקה', credential: 'c', email });
  const now = new Date();
  const hours = n => new Date(now.getTime() + (24 * 3 + n) * 3600 * 1000);
  const hold = n => holdBooking({ accountId: account.id, now, body: { start: hours(n).toISOString(), end: hours(n).toISOString() } });
  for (let n = 0; n < MAX_OPEN_HOLDS_PER_ACCOUNT; n++) hold(n);
  assert.equal(openHoldCount(account.id), MAX_OPEN_HOLDS_PER_ACCOUNT);

  const sixth = hours(50);
  const request = () => book.POST({
    request: post({ ...goodBody, email, start: sixth.toISOString(), end: new Date(sixth.getTime() + 90 * 60_000).toISOString() }),
    cookies: cookieJar(), getClientAddress: () => '203.0.113.20', locals: {},
  });
  const refused = await request();
  assert.equal(refused.status, 429, 'over the cap');
  assert.match((await refused.json()).error, /מחכים לאישור/);

  handle().prepare("UPDATE pending_bookings SET expires_at = ? WHERE id = (SELECT MIN(id) FROM pending_bookings WHERE account_id = ?)")
    .run(new Date(now.getTime() - 1000).toISOString(), account.id);
  assert.equal(openHoldCount(account.id), MAX_OPEN_HOLDS_PER_ACCOUNT - 1, 'an expired hold is not open');
  const afterExpiry = await request();
  assert.notEqual(afterExpiry.status, 429, 'the freed place is usable (this one may still fail later, for the slot)');
});

test('book: an overlong or non-text student code is refused before anything is enrolled', async () => {
  resetBookingLimits();
  for (const code of ['x'.repeat(41), 12, { a: 1 }]) {
    const response = await book.POST({
      request: post({ ...goodBody, email: 'code@example.test', code }),
      cookies: cookieJar(), getClientAddress: () => '203.0.113.21', locals: {},
    });
    assert.equal(response.status, 400, JSON.stringify(code).slice(0, 20));
  }
  assert.equal(handle().prepare("SELECT COUNT(*) AS n FROM accounts WHERE email = 'code@example.test'").get().n, 0);
});

test('book: confirming a held booking is rate limited, valid token or not', async () => {
  resetBookingLimits();
  const confirm = () => book.POST({
    request: post({ confirm: 'not-a-token' }), cookies: cookieJar(), getClientAddress: () => '203.0.113.22', locals: {},
  });
  for (let i = 0; i < 60; i++) assert.equal((await confirm()).status, 410, 'a bad token is answered, not limited, within the limit');
  assert.equal((await confirm()).status, 429);
});

test('limits: an address already over its own limit does not use up the shared budget', () => {
  resetLoginLimits(); resetBookingLimits();
  for (let i = 0; i < 5; i++) allowLoginAttempt('198.51.100.30');
  for (let i = 0; i < 100; i++) assert.equal(allowLoginAttempt('198.51.100.30'), false);
  assert.equal(allowLoginAttempt('198.51.100.31'), true, 'the site-wide budget is still there for someone else');

  for (let i = 0; i < 30; i++) allowBooking('203.0.113.30', `other${i}@example.test`);
  for (let i = 0; i < 50; i++) assert.equal(allowBooking('203.0.113.30', 'family@example.test'), false);
  assert.equal(allowBooking('203.0.113.31', 'family@example.test'), true, 'the family\'s own budget is still there');
});

/* ── /api/availability ── */

test('availability: a client over the limit gets 429', async () => {
  resetBookingLimits();
  for (let i = 0; i < 60; i++) allowAvailabilityRead('203.0.113.8');
  const response = await availability.GET({
    url: new URL('http://localhost/api/availability?duration=45'), locals: {}, getClientAddress: () => '203.0.113.8',
  });
  assert.equal(response.status, 429);
});

test('availability: duration and ids are whole numbers, not numbers followed by text', async () => {
  resetBookingLimits();
  const ask = query => availability.GET({
    url: new URL(`http://localhost/api/availability?${query}`), locals: {}, getClientAddress: () => '203.0.113.20',
  });
  for (const query of ['duration=45minutes', 'duration=0x2d', 'duration=45.5', 'duration=+45', 'duration=']) {
    assert.equal((await ask(query)).status, 400, query);
  }
});

test('availability: a failure is logged, and its message is not sent to the visitor', async () => {
  resetBookingLimits();
  const logged = [];
  const original = console.error;
  console.error = (...parts) => logged.push(parts);
  try {
    // No `locals` at all makes the handler throw a TypeError whose message must stay server-side.
    const response = await availability.GET({
      url: new URL('http://localhost/api/availability?duration=45'), getClientAddress: () => '203.0.113.9',
    });
    assert.equal(response.status, 500);
    const body = await response.json();
    assert.doesNotMatch(JSON.stringify(body), /locals|undefined|Cannot read/);
    assert.match(body.error, /לא הצלחנו/);
    assert.ok(logged.some(parts => parts.some(part => part instanceof TypeError)), 'the cause is in the log');
  } finally { console.error = original; }
});
