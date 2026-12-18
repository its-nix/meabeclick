import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rateLimiter } from '../../src/lib/server/rate-limiter.ts';
import { allowLoginAttempt, forgiveLoginAttempt, resetLoginLimits, LOGIN_PER_CLIENT, LOGIN_GLOBAL, LOGIN_WINDOW_MS } from '../../src/lib/server/login-rate-limit.ts';
import { allowBooking, allowAvailabilityRead, resetBookingLimits } from '../../src/lib/server/booking-rate-limit.ts';

test('a limiter allows its limit per key per window, then opens again', () => {
  const limiter = rateLimiter({ name: 'test-window', windowMs: 1000, limit: 3 });
  limiter.reset();
  assert.deepEqual([1, 2, 3, 4].map(() => limiter.take('a', 0)), [true, true, true, false]);
  assert.equal(limiter.take('b', 0), true, 'another key is unaffected');
  assert.equal(limiter.take('a', 999), false);
  assert.equal(limiter.take('a', 1000), true, 'the window has passed');
});

test('a refunded attempt does not count', () => {
  const limiter = rateLimiter({ name: 'test-refund', windowMs: 1000, limit: 1 });
  limiter.reset();
  assert.equal(limiter.take('a', 0), true);
  limiter.refund('a');
  assert.equal(limiter.take('a', 1), true);
  assert.equal(limiter.take('a', 2), false);
});

test('rotating keys cannot grow the table: expired entries make room, live ones are never evicted', () => {
  const limiter = rateLimiter({ name: 'test-bound', windowMs: 1000, limit: 1, maxKeys: 3 });
  limiter.reset();
  for (const [key, at] of [['old', 0], ['b', 500], ['c', 600]]) limiter.take(key, at);
  assert.equal(limiter.take('d', 700), false, 'the table is full of live keys, so a new key is refused');
  assert.equal(limiter.take('old', 701), false, 'and the oldest key keeps its count: a flood of new keys cannot reset it');
  assert.equal(limiter.take('d', 1001), true, "'old' has expired and made room");
  assert.equal(limiter.take('c', 1002), false, 'a live key is still counted');
  limiter.take('e', 1800);                        // everything from before 800 has expired and goes first
  assert.equal(limiter.take('c', 1801), true);
});

test('a refund after the window rolled over does not touch the new window', () => {
  const limiter = rateLimiter({ name: 'test-refund-roll', windowMs: 1000, limit: 2 });
  limiter.reset();
  assert.equal(limiter.take('a', 0), true);       // the attempt that will be refunded
  assert.equal(limiter.take('a', 1500), true);    // a new window: this one is count 1
  limiter.refund('a', 0);                         // the first attempt's window is gone
  assert.equal(limiter.take('a', 1501), true);
  assert.equal(limiter.take('a', 1502), false, 'the new window still holds both of its attempts');
  limiter.refund('a', 1500);                      // an attempt of this window is given back
  assert.equal(limiter.take('a', 1503), false, 'only one was given back, and the refused attempt counts too');
  limiter.refund('a', 1500);
  limiter.refund('a', 1500);
  assert.equal(limiter.take('a', 1504), true);
});

test('login: five attempts per client in 15 minutes, a different client is unaffected', () => {
  resetLoginLimits();
  for (let i = 0; i < LOGIN_PER_CLIENT; i++) assert.equal(allowLoginAttempt('198.51.100.1', 0), true);
  assert.equal(allowLoginAttempt('198.51.100.1', 1), false);
  assert.equal(allowLoginAttempt('198.51.100.2', 1), true);
  assert.equal(allowLoginAttempt('198.51.100.1', LOGIN_WINDOW_MS), true);
});

test('login: a correct password gives its attempt back', () => {
  resetLoginLimits();
  for (let i = 0; i < LOGIN_PER_CLIENT * 3; i++) {
    assert.equal(allowLoginAttempt('198.51.100.3', 0), true);
    forgiveLoginAttempt('198.51.100.3');
  }
});

test('login: a flood spread over many addresses still hits the site-wide cap', () => {
  resetLoginLimits();
  let allowed = 0;
  for (let i = 0; i < LOGIN_GLOBAL + 20; i++) if (allowLoginAttempt(`203.0.113.${i}`, 0)) allowed += 1;
  assert.equal(allowed, LOGIN_GLOBAL);
});

test('booking: per client and per email, each counted whichever trips first', () => {
  resetBookingLimits();
  for (let i = 0; i < 10; i++) assert.equal(allowBooking(`192.0.2.${i}`, 'same@example.test'), true);
  assert.equal(allowBooking('192.0.2.99', 'same@example.test'), false, 'the eleventh request for one email, from a new address');
  resetBookingLimits();
  for (let i = 0; i < 30; i++) assert.equal(allowBooking('192.0.2.1', `family${i}@example.test`), true);
  assert.equal(allowBooking('192.0.2.1', 'another@example.test'), false, 'the thirty-first from one address');
});

test('availability: 60 reads a minute per client', () => {
  resetBookingLimits();
  for (let i = 0; i < 60; i++) assert.equal(allowAvailabilityRead('192.0.2.7'), true);
  assert.equal(allowAvailabilityRead('192.0.2.7'), false);
  assert.equal(allowAvailabilityRead('192.0.2.8'), true);
});
