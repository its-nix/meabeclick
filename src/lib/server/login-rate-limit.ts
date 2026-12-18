/**
 * Brute-force limit for the tutor password login, kept apart from the family
 * link limiter (access-rate-limit.ts) so one cannot spend the other's budget.
 *
 * An attempt is counted when it starts, not when it fails, so a burst of
 * parallel guesses cannot all slip in before the first failure is recorded;
 * a correct password gives its attempt back.
 */
import { rateLimiter } from './rate-limiter.ts';

export const LOGIN_WINDOW_MS = 15 * 60_000;
export const LOGIN_PER_CLIENT = 5;
export const LOGIN_GLOBAL = 50;

const perClient = rateLimiter({ name: 'login-client', windowMs: LOGIN_WINDOW_MS, limit: LOGIN_PER_CLIENT });
// The per-client limit alone does not stop guesses spread across many addresses.
const everyone = rateLimiter({ name: 'login-global', windowMs: LOGIN_WINDOW_MS, limit: LOGIN_GLOBAL, maxKeys: 1 });
const ALL = '*';

/** Counts one attempt; false means this client, or the whole site, is over its limit.
 *  A client already over its own limit is turned away before the site-wide count,
 *  so one noisy address cannot use up everyone else's budget. */
export function allowLoginAttempt(client: string, now: number = Date.now()): boolean {
  if (!perClient.take(client, now)) return false;
  if (everyone.take(ALL, now)) return true;
  perClient.refund(client, now);
  return false;
}

/** A correct password is not a failure: give its attempt back. */
export function forgiveLoginAttempt(client: string, attemptedAt?: number): void {
  perClient.refund(client, attemptedAt);
  everyone.refund(ALL, attemptedAt);
}

/** Test hook. */
export function resetLoginLimits(): void {
  perClient.reset();
  everyone.reset();
}
