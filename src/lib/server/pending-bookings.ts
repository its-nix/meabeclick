/**
 * A booking held until its family confirms it — see migration 021 and
 * docs/superpowers/specs/2026-09-28-confirm-known-email-booking-design.md.
 *
 * Holding is what OVERLAP_SOURCE (entities.ts) reads; confirming is one
 * atomic claim, after which /api/book books the stored body the ordinary way.
 */
import type { ParseIntakeResult } from './booking-intake.ts';
import { handle } from './db.ts';
import { mintPendingToken } from './family-auth.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

/** A day from `now`, or the lesson's start if that comes first: a hold
 *  never outlives the lesson it is for. */
export function holdExpiry(now: Date, start: string): string {
  const dayLater = now.getTime() + DAY_MS;
  const lesson = Date.parse(start);
  return new Date(Number.isFinite(lesson) ? Math.min(dayLater, lesson) : dayLater).toISOString();
}

export interface HeldBooking {
  id: number;
  accountId: number;
  body: Record<string, unknown> & { start: string; end: string };
  expiresAt: string;
  /** Who the hold is with (migration 029); null only for holds older than it. */
  teacherId: number | null;
  intake: Extract<ParseIntakeResult, { ok: true }> | null;
  /** The receipts verified when the booking was held (migration 086): server-written, as stored; read with heldFilesOf. */
  heldFiles: unknown;
}

/** Holds the hour. The caller has already checked it is free, with no
 *  `await` in between — the same rule as reserveBooking. */
export function holdBooking(h: {
  accountId: number;
  body: Record<string, unknown> & { start: string; end: string };
  /** Who it is held with (migration 029). */
  teacherId?: number | null;
  /** The verified file receipts to keep with the hold (migration 086); never taken from `body`. */
  heldFiles?: unknown;
  now?: Date;
}): number {
  const now = h.now ?? new Date();
  const info = handle().prepare(`
    INSERT INTO pending_bookings (account_id, body, start, "end", at, expires_at, teacher_id, held_files)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(h.accountId, JSON.stringify(h.body), h.body.start, h.body.end,
         now.toISOString(), holdExpiry(now, h.body.start), h.teacherId ?? null,
         h.heldFiles == null ? null : JSON.stringify(h.heldFiles));
  return Number(info.lastInsertRowid);
}

type Row = { validated_intake: string | null; held_files: string | null; id: number; account_id: number; body: string; expires_at: string; teacher_id: number | null };
/** A column nothing else depends on must not break the hold it sits on: a row that does not parse has no files. */
function parsedOrNull(text: string | null): unknown {
  if (!text) return null;
  try { return JSON.parse(text); } catch { return null; }
}
const toHeld = (r: Row): HeldBooking => ({
  id: r.id, accountId: r.account_id, body: JSON.parse(r.body), expiresAt: r.expires_at, teacherId: r.teacher_id, intake: r.validated_intake ? JSON.parse(r.validated_intake) : null,
  heldFiles: parsedOrNull(r.held_files),
});
const LIVE = `status = 'pending' AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`;

/** How many confirmations one family may have waiting at once: each holds an hour off the calendar. */
export const MAX_OPEN_HOLDS_PER_ACCOUNT = 5;

/** How many holds on this account can still be confirmed. */
export function openHoldCount(accountId: number): number {
  return (handle().prepare(`SELECT COUNT(*) AS n FROM pending_bookings WHERE account_id = ? AND ${LIVE}`)
    .get(accountId) as { n: number }).n;
}

/** A hold that can still be confirmed, or null. */
export function pendingById(id: number): HeldBooking | null {
  const r = handle().prepare(`SELECT id, account_id, body, expires_at, teacher_id, validated_intake, held_files FROM pending_bookings WHERE id = ? AND ${LIVE}`)
    .get(id) as Row | undefined;
  return r ? toHeld(r) : null;
}

/** Releases a live hold so the reservation can take its hour in the same transaction. */
export function claimPending(id: number): HeldBooking | null {
  const held = pendingById(id);
  if (!held) return null;
  const changed = handle().prepare(`UPDATE pending_bookings SET status = 'confirmed' WHERE id = ? AND ${LIVE}`).run(id).changes;
  return changed === 1 ? held : null;
}

export interface ConfirmationOutcome {
  status: number;
  body: Record<string, unknown>;
}

// Keep the receipt with the hold so a retry after restart cannot charge again.
export function saveConfirmationOutcome(id: number, outcome: ConfirmationOutcome): void {
  handle().prepare(`
    UPDATE pending_bookings SET body = json_set(body, '$.confirmationOutcome', json(?))
    WHERE id = ? AND status = 'confirmed'
  `).run(JSON.stringify(outcome), id);
}

export function confirmedOutcome(id: number): { accountId: number; outcome: ConfirmationOutcome } | null {
  const row = handle().prepare(`
    SELECT account_id, json_extract(body, '$.confirmationOutcome') AS outcome
    FROM pending_bookings WHERE id = ? AND status = 'confirmed'
  `).get(id) as { account_id: number; outcome: string | null } | undefined;
  return row?.outcome ? { accountId: row.account_id, outcome: JSON.parse(row.outcome) } : null;
}

/** The link in the confirmation email. */
export function confirmLink(held: { id: number; expiresAt: string }): string {
  const token = mintPendingToken(held.id, Date.parse(held.expiresAt));
  const site = (process.env.SITE_URL ?? '').replace(/\/+$/, '');
  return `${site}/confirm-booking?t=${token}`;
}
