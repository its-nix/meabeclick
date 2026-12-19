/**
 * The booking form's own fields, checked at the public boundary.
 *
 * A request body is unvalidated JSON, not the BookBody shape it is typed as.
 * The route's isComplete() already refuses a field that is not a string or is
 * too long, with one "details missing" message. This check runs first and adds
 * what that one lacks: trimmed values, a clear "too long" answer, the same
 * Israeli phone rule the booking form uses, and optional notes that are never
 * turned into "[object Object]".
 */
import { isIsraeliPhone } from '../contact.ts';

/** Longest value each field may hold, after trimming. The booking route's
 *  completeness check uses the same numbers, and the Next form slices name to 100,
 *  level to 60 and phone to 30. The phone needs its own cap: isIsraeliPhone ignores
 *  spaces and dashes, so padding alone would otherwise pass it at any length. */
export const BOOKING_FIELD_LIMITS = { name: 100, subject: 60, level: 60, phone: 30 } as const;

const TEXT_FIELDS = ['name', 'subject', 'phone', 'level'] as const;
const OPTIONAL_TEXT = ['request', 'topic'] as const;

export type BookingFieldProblem = 'incomplete' | 'too-long' | 'phone';

/**
 * Trims the text fields in place and says what is wrong, or null.
 * A field that is present but not a string makes the booking incomplete;
 * an optional note sent as a number keeps its text ("5"), and one sent as an
 * object or array is dropped, as if it had not been sent.
 */
export function checkBookingFields(body: Record<string, unknown>): BookingFieldProblem | null {
  for (const key of OPTIONAL_TEXT) {
    const value = body[key];
    if (typeof value === 'number' || typeof value === 'boolean') body[key] = String(value);
    else if (value !== undefined && typeof value !== 'string') delete body[key];
  }
  for (const key of TEXT_FIELDS) {
    const value = body[key];
    if (value === undefined || value === null) continue;
    if (typeof value !== 'string') return 'incomplete';
    body[key] = value.trim();
  }
  for (const [key, max] of Object.entries(BOOKING_FIELD_LIMITS)) {
    const value = body[key];
    if (typeof value === 'string' && value.length > max) return 'too-long';
  }
  if (typeof body.phone === 'string' && body.phone && !isIsraeliPhone(body.phone)) return 'phone';
  return null;
}
