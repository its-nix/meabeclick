/**
 * A held booking, confirmed from the inbox it was sent to. Opening the link only shows the hold; the POST
 * confirms it, once, for a student the email is already on or a new one. Confirming proves the inbox, so it
 * also signs the family in for this browser session.
 */
import type { DatabaseSync } from 'node:sqlite';
import { studentsForEmail } from '../accounts.ts';
import { createSession } from '../auth/sessions.ts';
import { inTransaction } from '../db.ts';
import type { MasterTree } from '../../tree/master.ts';
import { afterBooking } from './after.ts';
import { when } from './emails.ts';
import { candidateTutors, stillOpen } from './availability.ts';
import { topicTitle, type BookingRequest } from './request.ts';
import { finishHold, readHold, type Hold } from './store.ts';
import { bookInTransaction, runAfter, type SubmitDeps } from './submit.ts';

export interface HoldView { when: string; minutes: number; topic: string; students: { id: number; name: string }[] }

export type ConfirmResult =
  | { kind: 'booked'; bookingId: number; studentId: number; sessionToken: string }
  | { kind: 'expired' } | { kind: 'taken' } | { kind: 'bad-student' };

/** The request a hold carries, or null when it is not one this code wrote. */
function requestOf(hold: Hold): BookingRequest | null {
  const r = hold.request as Partial<BookingRequest> | null;
  if (!r || typeof r !== 'object' || typeof r.firstName !== 'string' || typeof r.lastName !== 'string' || typeof r.grade !== 'number'
    || !Array.isArray(r.levels) || typeof r.minutes !== 'number' || typeof r.phone !== 'string') return null;
  return { ...(r as BookingRequest), email: hold.email, start: hold.start, end: hold.end };
}

/** The email's students who may take the held time: each keeps their own tutor. */
const studentsFor = (db: DatabaseSync, hold: Hold) =>
  studentsForEmail(db, hold.email).filter(s => candidateTutors(db, { studentId: s.id }).includes(hold.tutorId));

export function viewHold(db: DatabaseSync, master: MasterTree, token: string, now: Date): HoldView | null {
  const hold = readHold(db, token, now);
  const req = hold && requestOf(hold);
  if (!hold || !req) return null;
  return {
    when: when(hold.start), minutes: req.minutes, topic: topicTitle(master, req.topicKey, req.topicOther),
    students: studentsFor(db, hold).map(s => ({ id: s.id, name: `${s.firstName} ${s.lastName}` })),
  };
}

class Expired extends Error {}

export async function confirmHold(deps: SubmitDeps, token: string, choice: number | 'new', now: Date): Promise<ConfirmResult> {
  const { db } = deps;
  const hold = readHold(db, token, now);
  const req = hold && requestOf(hold);
  if (!hold || !req) return { kind: 'expired' };
  if (choice !== 'new' && !studentsFor(db, hold).some(s => s.id === choice)) return { kind: 'bad-student' };

  // The tutor may have removed or moved the event since the hold was made.
  if (!(await stillOpen(deps, hold.tutorId, hold.start, hold.end))) return { kind: 'taken' };

  let booked: { bookingId: number; studentId: number } | null;
  try {
    booked = inTransaction(db, () => {
      if (!readHold(db, token, deps.now())) throw new Expired(); // expired or confirmed while the calendar was read
      const b = bookInTransaction(deps, req, hold.tutorId, choice === 'new' ? null : choice, hold.id, false); // a held request never changes a chosen sibling's grade
      if (b && !finishHold(db, hold.id, b.bookingId)) throw new Expired(); // confirmed meanwhile: undo this booking
      return b;
    });
  } catch (e) {
    if (e instanceof Expired) return { kind: 'expired' };
    throw e;
  }
  if (!booked) return { kind: 'taken' };
  const done = booked;
  await runAfter(deps, () => afterBooking(deps, done.bookingId, hold.fileIds));
  const session = createSession(db, { kind: 'family', email: hold.email, studentId: booked.studentId }, false, now);
  return { kind: 'booked', bookingId: booked.bookingId, studentId: booked.studentId, sessionToken: session.token };
}
