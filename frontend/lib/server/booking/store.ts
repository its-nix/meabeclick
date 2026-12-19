/**
 * Bookings, holds and charges (migration 6).
 *
 * Every time is stored as Date#toISOString() (UTC, fixed width), so plain
 * text comparison orders them; inputs are normalized on the way in. Two
 * ranges overlap when start < otherEnd AND otherStart < end, so touching
 * edges do not clash. A hold is live while it is pending and unexpired.
 */
import type { DatabaseSync } from 'node:sqlite';
import { inTransaction } from '../db.ts';
import { hashToken, newToken, TOKEN_PATTERN } from '../auth/tokens.ts';
import { planFor } from '../../shared/plans.ts';

export interface NewBooking {
  studentId: number; tutorId: number; start: string; end: string; minutes: 45 | 90 | 135; mode: 'online' | 'in_person';
  topicKey: string | null; topicOther: string | null; note: string; phone: string; contactEmail: string;
}
export interface Booking extends NewBooking {
  id: number; status: 'booked' | 'cancelled'; calendarEventId: string | null; calendarFailedAt: string | null; createdAt: string;
}
export interface Hold { id: number; email: string; tutorId: number; start: string; end: string; request: unknown; fileIds: number[]; expiresAt: string }

export const HOLD_HOURS = 24, MAX_OPEN_HOLDS = 5;

const iso = (x: string | Date): string => new Date(x).toISOString();

/** Booked lessons and live holds of the tutor that overlap [fromIso, toIso). */
export function busyFor(db: DatabaseSync, tutorId: number, fromIso: string, toIso: string, now: Date): { start: string; end: string }[] {
  const from = iso(fromIso), to = iso(toIso), n = iso(now);
  const rows = db.prepare(`
    SELECT start, "end" FROM bookings WHERE tutor_id = ? AND status = 'booked' AND history_only = 0 AND start < ? AND ? < "end"
    UNION ALL
    SELECT start, "end" FROM booking_holds WHERE tutor_id = ? AND status = 'pending' AND expires_at > ? AND start < ? AND ? < "end"
    ORDER BY start, "end"`).all(tutorId, to, from, tutorId, n, to, from) as { start: string; end: string }[];
  return rows.map(r => ({ start: r.start, end: r.end }));
}

export function slotTaken(db: DatabaseSync, tutorId: number, start: string, end: string, now: Date, exceptHoldId?: number): boolean {
  const s = iso(start), e = iso(end), n = iso(now);
  const booked = db.prepare(`SELECT 1 FROM bookings WHERE tutor_id = ? AND status = 'booked' AND history_only = 0 AND start < ? AND ? < "end" LIMIT 1`).get(tutorId, e, s);
  if (booked) return true;
  const held = db.prepare(`SELECT 1 FROM booking_holds WHERE tutor_id = ? AND status = 'pending' AND expires_at > ?
    AND start < ? AND ? < "end" AND id != ? LIMIT 1`).get(tutorId, n, e, s, exceptHoldId ?? -1);
  return !!held;
}

/** The booking and its charge, at its plan's price. Runs inside the caller's
 *  transaction when there is one. */
export function insertBooking(db: DatabaseSync, b: NewBooking, now: Date): { bookingId: number; chargeId: number } {
  const plan = planFor(b.minutes);
  if (!plan) throw new Error('bad minutes');
  const n = iso(now);
  return inTransaction(db, () => {
    const r = db.prepare(`INSERT INTO bookings (student_id, tutor_id, start, "end", minutes, mode, topic_key, topic_other, note, phone, contact_email, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      b.studentId, b.tutorId, iso(b.start), iso(b.end), b.minutes, b.mode, b.topicKey, b.topicOther, b.note, b.phone, b.contactEmail, n);
    const bookingId = Number(r.lastInsertRowid);
    const c = db.prepare(`INSERT INTO charges (booking_id, student_id, amount_agorot, status, created_at, updated_at) VALUES (?, ?, ?, 'owed', ?, ?)`)
      .run(bookingId, b.studentId, plan.shekels * 100, n, n);
    return { bookingId, chargeId: Number(c.lastInsertRowid) };
  });
}

interface BookingRow {
  id: number; student_id: number; tutor_id: number; start: string; end: string; minutes: number; mode: string;
  topic_key: string | null; topic_other: string | null; note: string; phone: string; contact_email: string; status: string;
  calendar_event_id: string | null; calendar_failed_at: string | null; created_at: string;
}

export function getBooking(db: DatabaseSync, id: number): Booking | null {
  const r = db.prepare('SELECT * FROM bookings WHERE id = ?').get(id) as BookingRow | undefined;
  if (!r) return null;
  return {
    id: Number(r.id), studentId: Number(r.student_id), tutorId: Number(r.tutor_id), start: r.start, end: r.end,
    minutes: Number(r.minutes) as 45 | 90 | 135, mode: r.mode as 'online' | 'in_person',
    topicKey: r.topic_key, topicOther: r.topic_other, note: r.note, phone: r.phone, contactEmail: r.contact_email,
    status: r.status as 'booked' | 'cancelled', calendarEventId: r.calendar_event_id, calendarFailedAt: r.calendar_failed_at, createdAt: r.created_at,
  };
}

/** A pending hold on the slot, in its own transaction. Refused when the email
 *  already has MAX_OPEN_HOLDS live holds, or when a booking or a live hold
 *  overlaps. It lives until min(now + 24 h, the lesson's start). */
export function createHold(
  db: DatabaseSync, h: { email: string; tutorId: number; start: string; end: string; request: unknown; fileIds: number[] }, now: Date,
): { holdId: number; token: string } | 'too-many' | 'taken' {
  const start = iso(h.start), end = iso(h.end), n = iso(now);
  return inTransaction(db, () => {
    const open = db.prepare(`SELECT COUNT(*) AS n FROM booking_holds WHERE email = ? AND status = 'pending' AND expires_at > ?`).get(h.email, n) as { n: number };
    if (Number(open.n) >= MAX_OPEN_HOLDS) return 'too-many' as const;
    if (slotTaken(db, h.tutorId, start, end, now)) return 'taken' as const;
    const expires = iso(new Date(Math.min(now.getTime() + HOLD_HOURS * 3600_000, Date.parse(start))));
    const token = newToken();
    const r = db.prepare(`INSERT INTO booking_holds (token_hash, email, tutor_id, start, "end", request, file_ids, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(hashToken(token), h.email, h.tutorId, start, end, JSON.stringify(h.request), JSON.stringify(h.fileIds), n, expires);
    return { holdId: Number(r.lastInsertRowid), token };
  });
}

interface HoldRow { id: number; email: string; tutor_id: number; start: string; end: string; request: string; file_ids: string; expires_at: string }

const fileIdsOf = (raw: string): number[] => {
  try { const v: unknown = JSON.parse(raw); return Array.isArray(v) ? v.filter((x): x is number => Number.isInteger(x)) : []; } catch { return []; }
};

/** The hold behind a token, while it is pending and unexpired; else null. */
export function readHold(db: DatabaseSync, token: string, now: Date): Hold | null {
  if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) return null;
  const r = db.prepare(`SELECT id, email, tutor_id, start, "end", request, file_ids, expires_at FROM booking_holds
    WHERE token_hash = ? AND status = 'pending' AND expires_at > ?`).get(hashToken(token), iso(now)) as HoldRow | undefined;
  if (!r) return null;
  let request: unknown = null;
  try { request = JSON.parse(r.request); } catch { request = null; }
  return {
    id: Number(r.id), email: r.email, tutorId: Number(r.tutor_id), start: r.start, end: r.end,
    request, fileIds: fileIdsOf(r.file_ids), expiresAt: r.expires_at,
  };
}

/** pending → confirmed, once. */
export function finishHold(db: DatabaseSync, holdId: number, bookingId: number): boolean {
  const r = db.prepare(`UPDATE booking_holds SET status = 'confirmed', booking_id = ? WHERE id = ? AND status = 'pending'`).run(bookingId, holdId);
  return Number(r.changes) === 1;
}

/** pending → expired now, freeing its slot; for a hold nobody can confirm. */
export function cancelHold(db: DatabaseSync, holdId: number): void {
  db.prepare(`UPDATE booking_holds SET status = 'expired' WHERE id = ? AND status = 'pending'`).run(holdId);
}

/** Pending holds past their expiry become expired; returns them with their files. */
export function expireHolds(db: DatabaseSync, now: Date): { holdId: number; fileIds: number[] }[] {
  const rows = db.prepare(`UPDATE booking_holds SET status = 'expired' WHERE status = 'pending' AND expires_at <= ?
    RETURNING id, file_ids`).all(iso(now)) as { id: number; file_ids: string }[];
  return rows.map(r => ({ holdId: Number(r.id), fileIds: fileIdsOf(r.file_ids) })).sort((a, b) => a.holdId - b.holdId);
}

/** Records the calendar write: the event, or the failure to add it by hand. */
export function markCalendar(db: DatabaseSync, bookingId: number, r: { calendarId: string; eventId: string } | { error: string }, now: Date): void {
  if ('error' in r) {
    db.prepare('UPDATE bookings SET calendar_failed_at = ?, calendar_error = ? WHERE id = ?').run(iso(now), r.error, bookingId);
  } else {
    db.prepare('UPDATE bookings SET calendar_id = ?, calendar_event_id = ?, calendar_failed_at = NULL, calendar_error = NULL WHERE id = ?')
      .run(r.calendarId, r.eventId, bookingId);
  }
}
