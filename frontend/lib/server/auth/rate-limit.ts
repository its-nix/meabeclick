import type { DatabaseSync } from 'node:sqlite';
import { inTransaction } from '../db.ts';

/** True while key has fewer than limit attempts in the window; only allowed attempts are recorded. */
export function allow(db: DatabaseSync, key: string, limit: number, windowMs: number, now: Date): boolean {
  const cutoff = new Date(now.getTime() - windowMs).toISOString();
  return inTransaction(db, () => {
    db.prepare('DELETE FROM rate_events WHERE key = ? AND at <= ?').run(key, cutoff);
    const { n } = db.prepare('SELECT COUNT(*) AS n FROM rate_events WHERE key = ?').get(key) as { n: number };
    if (Number(n) >= limit) return false;
    db.prepare('INSERT INTO rate_events (key, at) VALUES (?, ?)').run(key, now.toISOString());
    return true;
  });
}
