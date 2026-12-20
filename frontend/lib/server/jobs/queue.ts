/**
 * The durable job queue (migration 7). One row per job, unique by key, so enqueueing twice is harmless.
 *
 * A claim takes a lease and bumps the attempt number; finishing or failing needs the same attempt and a live
 * lease, so a run whose lease ran out (the process died, or it took too long) can never overwrite the next one.
 * Times are Date#toISOString(), so text comparison orders them. Errors are stored as short codes, never messages.
 */
import type { DatabaseSync } from 'node:sqlite';
import { inTransaction } from '../db.ts';
import { DriveError } from '../drive/api.ts';

export type JobState = 'queued' | 'running' | 'done' | 'failed';
export interface Job {
  id: number; kind: string; key: string; studentId: number | null; payload: unknown; state: JobState;
  attempts: number; runAfter: string; leaseUntil: string | null; lastError: string | null; createdAt: string; updatedAt: string;
}

export const MAX_ATTEMPTS = 8, LEASE_MS = 600_000;
const BASE_DELAY_MS = 60_000, MAX_DELAY_MS = 3_600_000;
const CODE = /^[a-z0-9:._-]{1,80}$/;

/** 60 s × 2^(attempt − 1), at most an hour. */
export function retryDelayMs(attempt: number): number {
  return Math.min(BASE_DELAY_MS * 2 ** Math.max(0, attempt - 1), MAX_DELAY_MS);
}

type Row = {
  id: number; kind: string; key: string; student_id: number | null; payload: string; state: JobState; attempts: number;
  run_after: string; lease_until: string | null; last_error: string | null; created_at: string; updated_at: string;
};

function fromRow(r: Row): Job {
  let payload: unknown = null;
  try { payload = JSON.parse(r.payload); } catch { payload = null; }
  return {
    id: Number(r.id), kind: r.kind, key: r.key, studentId: r.student_id === null ? null : Number(r.student_id), payload,
    state: r.state, attempts: Number(r.attempts), runAfter: r.run_after, leaseUntil: r.lease_until, lastError: r.last_error,
    createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

/** The id of the new job, or of the one already queued under this key. */
export function enqueueJob(
  db: DatabaseSync, j: { kind: string; key: string; studentId: number | null; payload: unknown; runAfter?: string }, now: Date,
): number {
  const n = now.toISOString();
  db.prepare(`INSERT INTO jobs (kind, key, student_id, payload, run_after, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(key) DO NOTHING`).run(j.kind, j.key, j.studentId, JSON.stringify(j.payload ?? null), j.runAfter ?? n, n, n);
  const r = db.prepare('SELECT id FROM jobs WHERE key = ?').get(j.key) as { id: number };
  return Number(r.id);
}

/** The oldest due job of these kinds, leased to the caller with its attempt counted; null when none is due. */
export function claimJob(db: DatabaseSync, kinds: readonly string[], now: Date, leaseMs: number = LEASE_MS): Job | null {
  if (kinds.length === 0) return null;
  const n = now.toISOString();
  const marks = kinds.map(() => '?').join(', ');
  return inTransaction(db, () => {
    db.prepare(`UPDATE jobs SET state = 'failed', last_error = 'lease-expired', lease_until = NULL, updated_at = ?
      WHERE kind IN (${marks}) AND state = 'running' AND lease_until <= ? AND attempts >= ?`).run(n, ...kinds, n, MAX_ATTEMPTS);
    const due = db.prepare(`SELECT id FROM jobs WHERE kind IN (${marks})
      AND ((state = 'queued' AND run_after <= ?) OR (state = 'running' AND lease_until <= ?))
      ORDER BY run_after, id LIMIT 1`).get(...kinds, n, n) as { id: number } | undefined;
    if (!due) return null;
    const row = db.prepare(`UPDATE jobs SET state = 'running', attempts = attempts + 1, lease_until = ?, updated_at = ?
      WHERE id = ? RETURNING *`).get(new Date(now.getTime() + leaseMs).toISOString(), n, due.id) as Row;
    return fromRow(row);
  });
}

const live = `id = ? AND state = 'running' AND attempts = ? AND lease_until > ?`;

/** Done, if this attempt still holds the lease. */
export function finishJob(db: DatabaseSync, id: number, attempt: number, now: Date): boolean {
  const n = now.toISOString();
  const r = db.prepare(`UPDATE jobs SET state = 'done', lease_until = NULL, updated_at = ? WHERE ${live}`).run(n, id, attempt, n);
  return Number(r.changes) === 1;
}

/** Back to the queue after a delay, or failed at the last attempt; null when this attempt lost its lease. */
export function failJob(db: DatabaseSync, id: number, attempt: number, code: string, now: Date): 'retry' | 'failed' | null {
  const n = now.toISOString();
  const error = typeof code === 'string' && CODE.test(code) ? code : 'error';
  return inTransaction(db, () => {
    const row = db.prepare(`SELECT attempts FROM jobs WHERE ${live}`).get(id, attempt, n) as { attempts: number } | undefined;
    if (!row) return null;
    const attempts = Number(row.attempts);
    if (attempts >= MAX_ATTEMPTS) {
      db.prepare(`UPDATE jobs SET state = 'failed', last_error = ?, lease_until = NULL, updated_at = ? WHERE id = ?`).run(error, n, id);
      return 'failed' as const;
    }
    const runAfter = new Date(now.getTime() + retryDelayMs(attempts)).toISOString();
    db.prepare(`UPDATE jobs SET state = 'queued', last_error = ?, run_after = ?, lease_until = NULL, updated_at = ? WHERE id = ?`)
      .run(error, runAfter, n, id);
    return 'retry' as const;
  });
}

/** A failed job, queued again from scratch to run now. False for any job that is not failed. */
export function retryJob(db: DatabaseSync, id: number, now: Date): boolean {
  const n = now.toISOString();
  const r = db.prepare(`UPDATE jobs SET state = 'queued', attempts = 0, run_after = ?, lease_until = NULL, updated_at = ?
    WHERE id = ? AND state = 'failed'`).run(n, n, id);
  return Number(r.changes) === 1;
}

export function getJob(db: DatabaseSync, id: number): Job | null {
  const r = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as Row | undefined;
  return r ? fromRow(r) : null;
}

/** Jobs whose key starts with prefix, by id. */
export function jobsByKey(db: DatabaseSync, prefix: string): Job[] {
  const pattern = prefix.replace(/[\\%_]/g, c => `\\${c}`) + '%';
  return (db.prepare(`SELECT * FROM jobs WHERE key LIKE ? ESCAPE '\\' ORDER BY id`).all(pattern) as Row[]).map(fromRow);
}

/** Jobs that gave up, oldest change first. */
export function failedJobs(db: DatabaseSync): Job[] {
  return (db.prepare(`SELECT * FROM jobs WHERE state = 'failed' ORDER BY updated_at, id`).all() as Row[]).map(fromRow);
}

/** A short code for the log and the row: never the message, which can hold names. */
export function safeErrorCode(err: unknown): string {
  if (err instanceof DriveError) return `drive:${err.code}`;
  const code = (err as { code?: unknown } | null)?.code;
  if (typeof code === 'string' && code) return code;
  return 'error';
}
