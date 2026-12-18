import { test } from 'node:test';
import assert from 'node:assert/strict';

let fresh = 0;

test('access attempts are bounded per client without blocking a different client', async () => {
  const { allowAccessAttempt } = await import(`../../src/lib/server/access-rate-limit.ts?test=${++fresh}`);

  for (let attempt = 0; attempt < 12; attempt++) {
    assert.equal(allowAccessAttempt('198.51.100.1'), true);
  }
  assert.equal(allowAccessAttempt('198.51.100.1'), false);
  for (let attempt = 13; attempt < 600; attempt++) {
    assert.equal(allowAccessAttempt('198.51.100.1'), false);
  }
  assert.equal(allowAccessAttempt('198.51.100.2'), true);
});
test('a window limit only counts what is counted and forgives after its window', async () => {
  const { windowLimit } = await import(`../../src/lib/server/access-rate-limit.ts?test=${++fresh}`);
  const limit = windowLimit(1_000, 2);
  assert.equal(limit.allows('a', 0), true);
  limit.count('a', 0);
  limit.count('a', 10);
  assert.equal(limit.allows('a', 20), false);
  assert.equal(limit.allows('b', 20), true);
  assert.equal(limit.allows('a', 1_000), true);
  limit.count('a', 1_000);
  assert.equal(limit.allows('a', 1_001), true);
});

test('wrong passwords lock one client out for fifteen minutes', async () => {
  const { loginFailures } = await import(`../../src/lib/server/access-rate-limit.ts?test=${++fresh}`);
  for (let attempt = 0; attempt < 10; attempt++) {
    assert.equal(loginFailures.allows('198.51.100.3', 0), true);
    loginFailures.count('198.51.100.3', 0);
  }
  assert.equal(loginFailures.allows('198.51.100.3', 15 * 60_000 - 1), false);
  assert.equal(loginFailures.allows('198.51.100.4', 0), true);
  assert.equal(loginFailures.allows('198.51.100.3', 15 * 60_000), true);
});

test('booking attempts are bounded per client per hour', async () => {
  const { allowBookingAttempt } = await import(`../../src/lib/server/access-rate-limit.ts?test=${++fresh}`);
  for (let attempt = 0; attempt < 20; attempt++) assert.equal(allowBookingAttempt('198.51.100.5', 0), true);
  assert.equal(allowBookingAttempt('198.51.100.5', 1), false);
  assert.equal(allowBookingAttempt('198.51.100.6', 1), true);
  assert.equal(allowBookingAttempt('198.51.100.5', 60 * 60_000), true);
});
