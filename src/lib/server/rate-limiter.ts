/**
 * A fixed-window, in-memory attempt counter, one instance per public endpoint.
 *
 * In-memory by design: production is one Node process, and a restart forgetting
 * the counts only gives an attacker a fresh window. The map is bounded: rotating
 * keys (addresses, emails) cannot grow it past `maxKeys`, because the expired
 * entries go first and then the oldest.
 */
import { singleton } from './singleton.ts';

type Bucket = { started: number; count: number };

export interface RateLimiter {
  /** Counts one attempt. False means the key is over its limit for this window. */
  take(key: string, now?: number): boolean;
  /** Gives one attempt back, for an attempt that turned out not to count. */
  refund(key: string): void;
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
        bucket = { started: now, count: 0 };
        buckets.delete(key);
        buckets.set(key, bucket);
        if (buckets.size > maxKeys) {
          for (const [other, value] of buckets) if (now - value.started >= windowMs) buckets.delete(other);
          for (const other of buckets.keys()) {
            if (buckets.size <= maxKeys) break;
            buckets.delete(other);
          }
        }
      }
      bucket.count += 1;
      return bucket.count <= limit;
    },
    refund(key) {
      const bucket = buckets.get(key);
      if (bucket && bucket.count > 0) bucket.count -= 1;
    },
    reset() {
      buckets.clear();
    },
  };
}
