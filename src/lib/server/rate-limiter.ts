/**
 * A fixed-window, in-memory attempt counter, one instance per public endpoint.
 *
 * In-memory by design: production is one Node process, and a restart forgetting
 * the counts only gives an attacker a fresh window. The map is bounded: rotating
 * keys (addresses, emails) cannot grow it past `maxKeys`. Expired entries are
 * dropped to make room; when every entry is still live, a NEW key is refused
 * rather than evicting a live one, because evicting would let a flood of
 * throwaway keys wipe the count of the key it is attacking. Keys already in the
 * table keep working.
 */
import { singleton } from './singleton.ts';

type Bucket = { started: number; count: number };

export interface RateLimiter {
  /** Counts one attempt. False means the key is over its limit for this window. */
  take(key: string, now?: number): boolean;
  /** Gives one attempt back, for an attempt that turned out not to count.
   *  `attemptedAt` is the `now` that attempt was taken at: if the key's window
   *  has rolled over since, the refund is dropped, because the attempt it
   *  belongs to is no longer in the count. */
  refund(key: string, attemptedAt?: number): void;
  /** Test hook. */
  reset(): void;
}

export function rateLimiter(
  { name, windowMs, limit, maxKeys = 5_000 }: { name: string; windowMs: number; limit: number; maxKeys?: number },
): RateLimiter {
  const buckets = singleton(`rate-limiter:${name}`, () => new Map<string, Bucket>());
  return {
    take(key, now = Date.now()) {
      let bucket = buckets.get(key);
      if (bucket && now - bucket.started >= windowMs) bucket = undefined;
      if (!bucket) {
        buckets.delete(key);
        if (buckets.size >= maxKeys) {
          // Oldest first: a bucket's position is the order its window started in.
          for (const [other, value] of buckets) {
            if (now - value.started < windowMs) break;
            buckets.delete(other);
          }
          if (buckets.size >= maxKeys) return false;
        }
        bucket = { started: now, count: 0 };
        buckets.set(key, bucket);
      }
      bucket.count += 1;
      return bucket.count <= limit;
    },
    refund(key, attemptedAt) {
      const bucket = buckets.get(key);
      if (!bucket || bucket.count <= 0) return;
      if (attemptedAt !== undefined && bucket.started > attemptedAt) return;
      bucket.count -= 1;
    },
    reset() {
      buckets.clear();
    },
  };
}
