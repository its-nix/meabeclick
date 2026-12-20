/**
 * Runs async work for one key one at a time, per database, in this process (the app runs one server process).
 * Each call starts after the previous one for the same key has settled, so checks inside fn see the earlier write.
 */
import type { DatabaseSync } from 'node:sqlite';

const chains = new WeakMap<DatabaseSync, Map<string, Promise<unknown>>>();

export function oneAtATime<T>(db: DatabaseSync, key: string, fn: () => Promise<T>): Promise<T> {
  let map = chains.get(db);
  if (!map) chains.set(db, (map = new Map()));
  const next = (map.get(key) ?? Promise.resolve()).then(fn, fn);
  const tail = next.catch(() => undefined);
  map.set(key, tail);
  tail.then(() => { if (map.get(key) === tail) map.delete(key); });
  return next;
}
