/**
 * A tutor cancels a lesson (owner ruling 2026-12-19: only tutors cancel, at any time; families ask on WhatsApp).
 *
 * Cancelling the lesson cancels its charge, unless the charge is paid: then it stays paid and any refund is by
 * hand. A charge the family had marked paid ("שילמתי") is cancelled too, and `kept` tells the tutor to check the
 * money. A taught lesson (one with a report) is not cancelled. The calendar event is removed after the cancel is
 * saved; a calendar failure never undoes it, and `calendarFailed` tells the tutor to delete the event by hand. Nothing is emailed: the tutor tells the family. The freed time is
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

export interface CancelOutcome {
  result: CancelResult;
  /** 'paid': the payment stays recorded; 'claimed': the family said it paid. Either way any refund is by hand. */
  kept: 'paid' | 'claimed' | null;
  /** The lesson's calendar event is still there. */
  calendarFailed: boolean;
}

export async function cancelBooking(deps: CancelDeps, tutor: Tutor, bookingId: number): Promise<CancelOutcome> {
  const { db } = deps;
  const refuse = (result: CancelResult): CancelOutcome => ({ result, kept: null, calendarFailed: false });
  const b = db.prepare('SELECT tutor_id, status, calendar_id, calendar_event_id FROM bookings WHERE id = ?').get(bookingId) as Row | undefined;
  if (!b) return refuse('not-found');
  if (Number(b.tutor_id) !== tutor.id) return refuse('forbidden'); // each tutor changes only their own schedule, the owner too
  if (b.status === 'cancelled') return refuse('already');
  if (db.prepare('SELECT 1 FROM lesson_reports WHERE booking_id = ?').get(bookingId)) return refuse('reported');

  const now = deps.now().toISOString();
  const outcome = inTransaction(db, () => {
    const changed = db.prepare("UPDATE bookings SET status = 'cancelled' WHERE id = ? AND status = 'booked'").run(bookingId).changes;
    // A second tap racing the first finds the booking already cancelled.
    if (Number(changed) === 0) return refuse('already');
    const before = db.prepare('SELECT status FROM charges WHERE booking_id = ?').get(bookingId) as { status: string } | undefined;
    db.prepare("UPDATE charges SET status = 'cancelled', updated_at = ? WHERE booking_id = ? AND status != 'paid'").run(now, bookingId);
    const kept = before?.status === 'paid' ? 'paid' : before?.status === 'claimed' ? 'claimed' : null;
    return { result: 'cancelled' as CancelResult, kept, calendarFailed: false } satisfies CancelOutcome;
  });
  if (outcome.result !== 'cancelled' || !b.calendar_id || !b.calendar_event_id) return outcome;

  if (!deps.calendarCancel) return { ...outcome, calendarFailed: true };
  try {
    await deps.calendarCancel(b.calendar_id, b.calendar_event_id);
    return outcome;
  } catch (e) {
    console.error(`[cancel] booking ${bookingId}: calendar event not removed:`, e instanceof Error ? e.message : e);
    return { ...outcome, calendarFailed: true };
  }
}
