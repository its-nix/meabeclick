/** The key that timers on the server send to the site's cron routes. */
import { createHash, timingSafeEqual } from 'node:crypto';

const digest = (s: string) => createHash('sha256').update(s, 'utf8').digest();

/** Compared in constant time, whatever the lengths. No key configured means nobody gets in. */
export function cronAuthorized(given: string | null, expected: string | null | undefined): boolean {
  if (typeof expected !== 'string' || expected === '' || typeof given !== 'string') return false;
  return timingSafeEqual(digest(given), digest(expected));
}
