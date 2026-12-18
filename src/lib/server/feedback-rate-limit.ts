/**
 * The in-memory rate limiter for `POST /api/feedback`
 * (src/routes/api/feedback/+server.ts), in its own module because a
 * SvelteKit `+server.ts` may only export HTTP method handlers, and so a
 * plain `node --test` can import it.
 *
 * Same shape as events-rate-limit.ts, but with its own singleton keys and
 * much lower ceilings: every accepted call can become a public GitHub
 * issue, so a flood must be stopped well before it reaches that size.
 * Two checks, per IP and then process-wide, so a flood spread across many
 * IPs is caught too. IPs are held in memory only and never written anywhere.
 *
 * Order matters: a call refused by the per-IP check never touches the
 * global counter, so one noisy IP cannot use up everyone else's budget.
 * The caller (feedback-handler.ts) asks only after the message has passed
 * validation, so malformed requests and honeypot hits spend no budget.
 */
import { singleton } from './singleton.ts';
import { sweepStaleRateLimitEntries } from './events-rate-limit.ts';

export const FEEDBACK_IP_MAX = 5;
export const FEEDBACK_IP_WINDOW_MS = 60 * 60 * 1000;
export const FEEDBACK_GLOBAL_MAX = 100;

const hits = singleton('feedback-rate', () => new Map<string, number[]>());
const globalHits = singleton('feedback-rate-global', () => ({ times: [] as number[], sweptAt: 0 }));

/** Returns false when this IP already has FEEDBACK_IP_MAX hits in the
 *  trailing hour, or the whole process already has FEEDBACK_GLOBAL_MAX;
 *  otherwise records the hit (both counters) and returns true. `now` is a
 *  parameter only so tests can control the clock. */
export function withinFeedbackRateLimit(ip: string, now: number = Date.now()): boolean {
  // At most once per window: drop keys of IPs that stopped calling, so the
  // map stays bounded under rotating IPs.
  if (now - globalHits.sweptAt >= FEEDBACK_IP_WINDOW_MS) {
    globalHits.sweptAt = now;
    sweepStaleRateLimitEntries(hits, now, FEEDBACK_IP_WINDOW_MS);
  }

  const windowStart = now - FEEDBACK_IP_WINDOW_MS;
  const ipTimes = (hits.get(ip) ?? []).filter((t) => t >= windowStart);
  if (ipTimes.length >= FEEDBACK_IP_MAX) {
    hits.set(ip, ipTimes);
    return false;
  }

  const globalTimes = globalHits.times.filter((t) => t >= windowStart);
  globalHits.times = globalTimes;
  if (globalTimes.length >= FEEDBACK_GLOBAL_MAX) return false;

  ipTimes.push(now);
  hits.set(ip, ipTimes);
  globalTimes.push(now);
  return true;
}
