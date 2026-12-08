import { handle, inTransaction } from './db.ts';
import { HEARD_DETAIL_MAX, HEARD_FROM_VALUES } from '../marketing-labels.ts';

/** Null means no recorded default (including genuinely unknown legacy data). */
export function familyAcquisitionSource(accountId: number): string | null {
  const row = handle().prepare('SELECT source FROM family_acquisition_sources WHERE account_id = ?')
    .get(accountId) as { source: string } | undefined;
  return row?.source ?? null;
}

/** Called only after a booking succeeds. An omitted answer may initialize
 * an unknown default, but never overwrites a newer answer from another tab. */
export function recordFamilyAcquisitionSource(accountId: number, source: string, explicitAnswer: boolean): void {
  if (!HEARD_FROM_VALUES.has(source)) throw new Error('Invalid acquisition source');
  const conflict = explicitAnswer
    ? 'DO UPDATE SET source = excluded.source, updated_at = excluded.updated_at'
    : 'DO NOTHING';
  handle().prepare(`
    INSERT INTO family_acquisition_sources (account_id, source, updated_at)
    VALUES (?, ?, ?) ON CONFLICT(account_id) ` + conflict)
    .run(accountId, source, new Date().toISOString());
}

/** One of the five self-report choices, or null for anything else — a
 *  stale client or a tampered request becomes "no answer", never a
 *  rejected booking over what is explicitly an optional question. */
export function sanitizeHeardFrom(raw: unknown): string | null {
  return typeof raw === 'string' && HEARD_FROM_VALUES.has(raw) ? raw : null;
}

/** The optional sentence after "אחר". Kept only together with that choice,
 *  trimmed, and cut at HEARD_DETAIL_MAX. Anything else — a detail sent with
 *  a different choice, a non-string, whitespace — becomes null, and never
 *  rejects the booking. */
export function sanitizeHeardDetail(raw: unknown, heardFrom: string | null): string | null {
  if (heardFrom !== 'other' || typeof raw !== 'string') return null;
  const s = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, HEARD_DETAIL_MAX);
  return s || null;
}

/** The answer a new family gives after its first booking was saved as unknown.
 * It fills in that booking too, because the marketing report counts bookings.
 * False once a source is already on file. */
export function answerFamilyAcquisitionSource(accountId: number, source: string, detail: string | null): boolean {
  return inTransaction(() => {
    if (familyAcquisitionSource(accountId) !== 'unknown') return false;
    recordFamilyAcquisitionSource(accountId, source, true);
    handle().prepare(`
      UPDATE bookings_v2 SET heard_from = ?, heard_from_detail = ?
      WHERE heard_from = 'unknown' AND id = (
        SELECT MAX(b.id) FROM bookings_v2 b JOIN students_v2 s ON s.id = b.student_id WHERE s.account_id = ?)`)
      .run(source, detail, accountId);
    return true;
  });
}
