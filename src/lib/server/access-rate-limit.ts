type Bucket = { started: number; count: number };

/**
 * A fixed-window counter per key. In memory by design: production is one Node
 * process, and a restart only forgives a few minutes of one client's history.
 * `allows` only looks; `count` records one attempt.
 */
export function windowLimit(windowMs: number, limit: number) {
  const keys = new Map<string, Bucket>();
  let swept = 0;
  return {
    allows(key: string, now = Date.now()): boolean {
      const bucket = keys.get(key);
      return !bucket || now - bucket.started >= windowMs || bucket.count < limit;
    },
    count(key: string, now = Date.now()) {
      let bucket = keys.get(key);
      if (!bucket || now - bucket.started >= windowMs) {
        bucket = { started: now, count: 0 };
        keys.set(key, bucket);
      }
      bucket.count += 1;
      if (keys.size > 2_000 && now - swept >= windowMs) {
        swept = now;
        for (const [k, value] of keys) if (now - value.started >= windowMs) keys.delete(k);
      }
    },
  };
}

/** Takes one attempt: true while the key is within its limit. */
function take(limiter: ReturnType<typeof windowLimit>, key: string, now: number): boolean {
  const allowed = limiter.allows(key, now);
  limiter.count(key, now);
  return allowed;
}

const accessClients = windowLimit(60_000, 12);
const accessSite = windowLimit(60_000, 600);

/** Access-code and Google sign-in attempts. Returns only a boolean; callers
 * keep the same public invalid-credential response. */
export function allowAccessAttempt(client: string): boolean {
  const now = Date.now();
  return take(accessClients, client, now) && take(accessSite, 'site', now);
}

/**
 * Wrong tutor passwords, per client: 10 in 15 minutes. Only failures count, so
 * the tutor signing in often is never slowed, and a guesser is stopped before
 * the password is even checked.
 */
export const loginFailures = windowLimit(15 * 60_000, 10);

/**
 * Booking requests from anyone not signed in as a tutor, per client: 20 an
 * hour. A family books one or two lessons; this stops one client from filling
 * the calendar, the student list and the mail queue with made-up bookings.
 * Refused requests count too, so probing with bad bodies is bounded as well.
 */
const bookingClients = windowLimit(60 * 60_000, 20);
export function allowBookingAttempt(client: string, now = Date.now()): boolean {
  return take(bookingClients, client, now);
}
