/**
 * Limits for the anonymous booking endpoints. Anyone on the internet can call
 * /api/book and /api/availability, and a booking makes an account, takes an
 * hour off the calendar and sends mail, so each is bounded per address (the
 * client's, and for a booking the family's too) before it does any of that.
 *
 * The limits are generous for a real family (several lessons in a sitting,
 * one school wi-fi) and small for a script.
 */
import { rateLimiter } from './rate-limiter.ts';

const HOUR_MS = 60 * 60_000;

const bookByClient = rateLimiter({ name: 'book-client', windowMs: HOUR_MS, limit: 30 });
const bookByEmail = rateLimiter({ name: 'book-email', windowMs: HOUR_MS, limit: 10 });
const confirmByClient = rateLimiter({ name: 'book-confirm-client', windowMs: HOUR_MS, limit: 60 });
const availabilityByClient = rateLimiter({ name: 'availability-client', windowMs: 60_000, limit: 60 });

/** Counts a booking request from this client for this (normalized) email. A
 *  client already over its own limit is turned away before the family's count,
 *  so one address cannot use up a family's budget by hammering it. */
export function allowBooking(client: string, email: string, now: number = Date.now()): boolean {
  if (!bookByClient.take(client, now)) return false;
  if (bookByEmail.take(email, now)) return true;
  bookByClient.refund(client, now);
  return false;
}

/** Counts a request to confirm a held booking, valid token or not. */
export function allowBookingConfirmation(client: string): boolean {
  return confirmByClient.take(client);
}

export function allowAvailabilityRead(client: string): boolean {
  return availabilityByClient.take(client);
}

/** Test hook. */
export function resetBookingLimits(): void {
  bookByClient.reset();
  bookByEmail.reset();
  confirmByClient.reset();
  availabilityByClient.reset();
}
