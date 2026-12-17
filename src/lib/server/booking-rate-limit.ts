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
const availabilityByClient = rateLimiter({ name: 'availability-client', windowMs: 60_000, limit: 60 });

/** Counts a booking request from this client for this (normalized) email. */
export function allowBooking(client: string, email: string): boolean {
  // Both are counted every time, so neither limit can be dodged by tripping the other first.
  const fromClient = bookByClient.take(client);
  const forEmail = bookByEmail.take(email);
  return fromClient && forEmail;
}

export function allowAvailabilityRead(client: string): boolean {
  return availabilityByClient.take(client);
}

/** Test hook. */
export function resetBookingLimits(): void {
  bookByClient.reset();
  bookByEmail.reset();
  availabilityByClient.reset();
}
