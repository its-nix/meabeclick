import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DB_PATH = join(mkdtempSync(join(tmpdir(), 'public-limits-')), 'test.sqlite');
process.env.SESSION_SECRET = 'public-limits-test-secret';
process.env.ADMIN_PASSWORD = 'correct horse battery staple';
process.env.SITE_URL = 'https://example.test';

registerHooks({ resolve(specifier, context, next) {
  for (const [prefix, path] of [['$server/', '../../src/lib/server/'], ['$lib/', '../../src/lib/']]) {
    if (specifier.startsWith(prefix)) return next(new URL(path + specifier.slice(prefix.length), import.meta.url).href, context);
  }
  return next(specifier, context);
} });

const login = await import('../../src/routes/api/login/+server.ts');
const book = await import('../../src/routes/api/book/+server.ts');
const availability = await import('../../src/routes/api/availability/+server.ts');
const { resetLoginLimits } = await import('../../src/lib/server/login-rate-limit.ts');
const { allowBooking, allowAvailabilityRead, resetBookingLimits } = await import('../../src/lib/server/booking-rate-limit.ts');
const { handle } = await import('../../src/lib/server/db.ts');
const { createAccount } = await import('../../src/lib/server/entities.ts');
const { holdBooking, openHoldCount } = await import('../../src/lib/server/pending-bookings.ts');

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

test('holds: only live holds count towards a family\'s cap', () => {
  const account = createAccount({ name: 'מחזיקה', credential: 'c', email: 'holds@example.test' });
  const now = new Date();
  const day = n => new Date(now.getTime() + n * 24 * 3600 * 1000).toISOString();
  const hold = start => holdBooking({ accountId: account.id, now, body: { start, end: start } });
  assert.equal(openHoldCount(account.id), 0);
  hold(day(3)); hold(day(4));
  assert.equal(openHoldCount(account.id), 2);
  handle().prepare("UPDATE pending_bookings SET expires_at = ? WHERE id = (SELECT MIN(id) FROM pending_bookings WHERE account_id = ?)")
    .run(new Date(now.getTime() - 1000).toISOString(), account.id);
  assert.equal(openHoldCount(account.id), 1, 'an expired hold is not open');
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
