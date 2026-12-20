import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { MIGRATIONS, type Migration } from './migrations.ts';

/**
 * Runs fn inside BEGIN IMMEDIATE … COMMIT, rolling back and rethrowing on error.
 * Inside an already open transaction it just runs fn: the outer one owns the commit.
 */
export function inTransaction<T>(db: DatabaseSync, fn: () => T): T {
  if (db.isTransaction) return fn();
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw err;
  }
}

/** Applies every migration not yet recorded in schema_version, in version order. */
export function migrate(db: DatabaseSync, registry: readonly Migration[]): void {
  const seen = new Set<number>();
  for (const m of registry) {
    if (!Number.isInteger(m.version) || m.version < 1) throw new Error(`migration ${m.name}: version must be a positive integer`);
    if (seen.has(m.version)) throw new Error(`migration version ${m.version} is used twice`);
    seen.add(m.version);
  }
  db.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)');
  const applied = new Set(
    db.prepare('SELECT version FROM schema_version').all().map(r => Number(r.version)),
  );
  const pending = [...registry].filter(m => !applied.has(m.version)).sort((a, b) => a.version - b.version);
  for (const m of pending) {
    inTransaction(db, () => {
      db.exec(m.sql);
      db.prepare('INSERT INTO schema_version (version, applied_at) VALUES (?, ?)').run(m.version, new Date().toISOString());
    });
  }
}

/** Opens a database, sets its pragmas and brings its schema up to date. */
export function openDatabase(path: string, registry: readonly Migration[] = MIGRATIONS): DatabaseSync {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON');
  if (path !== ':memory:') db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA busy_timeout = 5000');
  migrate(db, registry);
  return db;
}

/** Where the new backend's database lives: MEABECLICK_DB_PATH, else <DATA_DIR or ./data>/meabeclick.db. */
export function databasePath(env: Record<string, string | undefined> = process.env): string {
  return env.MEABECLICK_DB_PATH || resolve(env.DATA_DIR || './data', 'meabeclick.db');
}

let shared: DatabaseSync | null = null;

/** The app's one connection, opened on first use. */
export function database(): DatabaseSync {
  if (!shared) {
    const path = databasePath();
    mkdirSync(dirname(resolve(path)), { recursive: true });
    shared = openDatabase(path);
  }
  return shared;
}
