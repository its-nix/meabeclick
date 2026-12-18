// tests/unit/feedback-rate-limit.test.mjs
//
// The in-memory limiter behind POST /api/feedback
// (src/lib/server/feedback-rate-limit.ts). State is process-wide, so each
// test works in its own hour-spaced epoch (`now` is injected) and its own
// IPs; an earlier epoch's hits are always outside the window of a later one.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const {
  withinFeedbackRateLimit, FEEDBACK_IP_MAX, FEEDBACK_IP_WINDOW_MS, FEEDBACK_GLOBAL_MAX,
} = await import('../../src/lib/server/feedback-rate-limit.ts');

const BASE = Date.parse('2027-01-01T00:00:00.000Z');
const epoch = (n) => BASE + n * 2 * FEEDBACK_IP_WINDOW_MS;

test('limits are the specified values', () => {
  assert.equal(FEEDBACK_IP_MAX, 5);
  assert.equal(FEEDBACK_IP_WINDOW_MS, 60 * 60 * 1000);
  assert.equal(FEEDBACK_GLOBAL_MAX, 100);
});

test('the 6th call in the window for one IP is refused', () => {
  const now = epoch(1);
  for (let i = 0; i < FEEDBACK_IP_MAX; i++) {
    assert.equal(withinFeedbackRateLimit('10.0.0.1', now + i), true, `call ${i + 1} allowed`);
  }
  assert.equal(withinFeedbackRateLimit('10.0.0.1', now + 10), false);
});

test('a call after the window is allowed again', () => {
  const now = epoch(2);
  for (let i = 0; i < FEEDBACK_IP_MAX; i++) withinFeedbackRateLimit('10.0.0.2', now);
  assert.equal(withinFeedbackRateLimit('10.0.0.2', now + 1), false);
  assert.equal(withinFeedbackRateLimit('10.0.0.2', now + FEEDBACK_IP_WINDOW_MS + 1), true);
});

test('two IPs are counted separately', () => {
  const now = epoch(3);
  for (let i = 0; i < FEEDBACK_IP_MAX; i++) withinFeedbackRateLimit('10.0.0.3', now);
  assert.equal(withinFeedbackRateLimit('10.0.0.3', now), false);
  assert.equal(withinFeedbackRateLimit('10.0.0.4', now), true);
});

test('after FEEDBACK_GLOBAL_MAX accepted calls across many IPs the next IP is refused', () => {
  const now = epoch(4);
  for (let i = 0; i < FEEDBACK_GLOBAL_MAX; i++) {
    assert.equal(withinFeedbackRateLimit(`10.1.0.${i}`, now), true, `ip ${i} allowed`);
  }
  assert.equal(withinFeedbackRateLimit('10.1.1.0', now), false);
});

test('a refused per-IP call does not consume global budget', () => {
  const now = epoch(5);
  // One IP fills its own limit, then keeps hammering: all refused.
  for (let i = 0; i < FEEDBACK_IP_MAX; i++) assert.equal(withinFeedbackRateLimit('10.2.0.0', now), true);
  for (let i = 0; i < 50; i++) assert.equal(withinFeedbackRateLimit('10.2.0.0', now), false);
  // Global budget used so far: only the 5 accepted calls. The remaining
  // FEEDBACK_GLOBAL_MAX - 5 distinct IPs must all still get through.
  for (let i = 0; i < FEEDBACK_GLOBAL_MAX - FEEDBACK_IP_MAX; i++) {
    assert.equal(withinFeedbackRateLimit(`10.2.1.${i}`, now), true, `ip ${i} allowed`);
  }
  assert.equal(withinFeedbackRateLimit('10.2.2.0', now), false);
});
