/**
 * A tutor cancels a lesson (owner ruling 2026-12-19: only tutors cancel, at any time; families ask on WhatsApp).
 *
 * Cancelling the lesson cancels its charge, unless the charge is paid: then it stays paid and any refund is by
 * hand. A taught lesson (one with a report) is not cancelled. The calendar event is removed after the cancel is
 * saved, and a calendar failure never undoes it. Nothing is emailed: the tutor tells the family. The freed time is
 * offered again because busyFor counts only booked lessons.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { Tutor } from '../accounts.ts';
import { inTransaction } from '../db.ts';

export type CancelResult = 'cancelled' | 'not-found' | 'forbidden' | 'already' | 'reported';

export interface CancelDeps {
  db: DatabaseSync; now: () => Date;
  calendarCancel: ((calendarId: string, eventId: string) => Promise<unknown>) | null;
}

interface Row { tutor_id: number; status: string; calendar_id: string | null; calendar_event_id: string | null }

export async function cancelBooking(deps: CancelDeps, tutor: Tutor, bookingId: number): Promise<{ result: CancelResult; paidStays: boolean }> {
  const { db } = deps;
  const refuse = (result: CancelResult) => ({ result, paidStays: false });
  const b = db.prepare('SELECT tutor_id, status, calendar_id, calendar_event_id FROM bookings WHERE id = ?').get(bookingId) as Row | undefined;
  if (!b) return refuse('not-found');
  if (Number(b.tutor_id) !== tutor.id && tutor.role !== 'owner') return refuse('forbidden');
  if (b.status === 'cancelled') return refuse('already');
  if (db.prepare('SELECT 1 FROM lesson_reports WHERE booking_id = ?').get(bookingId)) return refuse('reported');

  const now = deps.now().toISOString();
  const outcome = inTransaction(db, () => {
    const changed = db.prepare("UPDATE bookings SET status = 'cancelled' WHERE id = ? AND status = 'booked'").run(bookingId).changes;
    // A second tap racing the first finds the booking already cancelled.
    if (Number(changed) === 0) return refuse('already');
    db.prepare("UPDATE charges SET status = 'cancelled', updated_at = ? WHERE booking_id = ? AND status != 'paid'").run(now, bookingId);
    const paid = db.prepare("SELECT 1 FROM charges WHERE booking_id = ? AND status = 'paid'").get(bookingId);
    return { result: 'cancelled' as CancelResult, paidStays: !!paid };
  });

  if (outcome.result === 'cancelled' && deps.calendarCancel && b.calendar_id && b.calendar_event_id) {
    try {
      await deps.calendarCancel(b.calendar_id, b.calendar_event_id);
    } catch (e) {
      console.error(`[cancel] booking ${bookingId}: calendar event not removed:`, e instanceof Error ? e.message : e);
    }
  }
  return outcome;
}
