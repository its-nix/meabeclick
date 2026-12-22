/**
 * A family's booking request, end to end. The calendars are read first (async); then one synchronous
 * transaction re-checks the slot and writes the student, the booking and its charge, so two submits
 * for one slot book it once. A signed-out request with an email already on a student is held until
 * that inbox confirms it: a booking never attaches to a student by a name.
 */
import { addStudentEmail, AccountError, createStudent, getStudent, studentsForEmail, setStudentGrade } from '../accounts.ts';
import { allow } from '../auth/rate-limit.ts';
import type { Session } from '../auth/sessions.ts';
import { inTransaction } from '../db.ts';
import type { DriveApi } from '../drive/api.ts';
import { storeFile, trashStoredFile } from '../drive/files.ts';
import type { Mailer } from '../mail.ts';
import type { MasterTree } from '../../tree/master.ts';
import { afterBooking, lessonFacts } from './after.ts';
import { candidateTutors, tutorFor, type SlotDeps } from './availability.ts';
import { holdConfirmEmail } from './emails.ts';
import { BOOKING_UPLOAD, type BookingRequest } from './request.ts';
import { safeFileName, sniffBookingFile } from './sniff.ts';
import { cancelHold, createHold, expireHolds, insertBooking, slotTaken } from './store.ts';
import { lessonPlace } from '../../shared/lesson-mode.ts';
import { readTutorCalendar } from './tutor-calendar.ts';
import { topicTitle } from './request.ts';

export interface SubmitDeps extends SlotDeps {
  master: MasterTree; drive: DriveApi | null; mailer: Mailer | null;
  calendar: { insert: (calendarId: string, event: object) => Promise<string> } | null; siteUrl: string;
  /** Runs the after-booking steps. The app passes one that does not wait, so the family's answer comes as soon as
   *  the booking is saved; without it they run before submit returns (the tests). */
  defer?: (job: () => Promise<unknown>) => void;
}

export type SubmitResult =
  | { kind: 'booked'; bookingId: number; studentId: number; filesMissing: number; notSaved: string[] }
  | { kind: 'held'; notSaved: string[] }
  | { kind: 'taken' }
  | { kind: 'refused'; code: 'not-offered' | 'other-tutor' | 'too-many-holds' | 'too-many' | 'mail' };

const HOUR = 3600_000;

export async function trashFiles(deps: SubmitDeps, ids: number[]): Promise<void> {
  if (!deps.drive) return;
  for (const id of ids) {
    await trashStoredFile(deps.db, deps.drive, id, deps.now()).catch(e => console.error(`booking: could not trash a file: ${(e as { code?: string }).code ?? 'error'}`));
  }
}

/**
 * Stores the files the site can take in the inbox; a file too big, of a type its bytes do not prove, or that Drive
 * did not take is left out and named, and never stored. Files never stop a booking.
 */
async function takeFiles(deps: SubmitDeps, files: File[]): Promise<{ ids: number[]; notSaved: string[] }> {
  const ids: number[] = [], notSaved: string[] = [];
  for (const file of files.slice(0, BOOKING_UPLOAD.maxFiles)) {
    if (file.size === 0 || file.size > BOOKING_UPLOAD.maxBytes || !deps.drive) {
      notSaved.push(shownName(file.name));
      continue;
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const sniffed = sniffBookingFile(bytes);
    if (!sniffed) {
      notSaved.push(shownName(file.name));
      continue;
    }
    try {
      const stored = await storeFile(deps.db, deps.drive, {
        folderKey: 'inbox/booking-files', name: safeFileName(file.name, sniffed.extension), kind: 'family-file', mimeType: sniffed.mime, bytes, studentId: null,
      }, deps.now());
      ids.push(stored.id);
    } catch (e) {
      notSaved.push(shownName(file.name));
      console.error(`booking: a file did not reach Drive: ${(e as { code?: string }).code ?? 'error'}`);
    }
  }
  return { ids, notSaved };
}

/** The name a family typed, made safe to show: no path, no control or direction characters, at most 80 characters. */
function shownName(raw: string): string {
  const leaf = raw.split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  return [...leaf.normalize('NFC').replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim()].slice(0, 80).join('') || 'קובץ';
}

/**
 * Inside a transaction: the student for this request (a new one, or the chosen one brought up to date), then the
 * booking and its charge. Null when the slot was taken meanwhile.
 */
export function bookInTransaction(
  deps: SubmitDeps, req: BookingRequest, tutorId: number, existing: number | null, exceptHoldId?: number, updateGrade = true,
): { bookingId: number; studentId: number } | null {
  const { db } = deps;
  const at = deps.now().toISOString();
  return inTransaction(db, () => {
    if (slotTaken(db, tutorId, req.start, req.end, deps.now(), exceptHoldId)) return null;
    let studentId: number;
    if (existing === null) {
      studentId = createStudent(db, {
        firstName: req.firstName, lastName: req.lastName, grade: req.grade, levels: req.levels, tutorId,
        payerEmail: req.email, studentEmail: req.studentEmail,
      }, deps.master, at);
    } else {
      studentId = existing;
      const s = getStudent(db, studentId)!;
      if (updateGrade && (s.grade !== req.grade || JSON.stringify(s.levels) !== JSON.stringify(req.levels))) setStudentGrade(db, studentId, req.grade, req.levels);
      if (req.studentEmail && !s.emails.some(e => e.email === req.studentEmail)) {
        try {
          addStudentEmail(db, studentId, req.studentEmail, at);
        } catch (e) {
          if (!(e instanceof AccountError)) throw e; // no room for a third email, or it is taken: the booking still goes ahead
        }
      }
    }
    db.prepare('UPDATE students SET phone = ? WHERE id = ?').run(req.phone, studentId);
    const { bookingId } = insertBooking(db, {
      studentId, tutorId, start: req.start, end: req.end, minutes: req.minutes, mode: req.mode,
      topicKey: req.topicKey, topicOther: req.topicOther, note: req.note, phone: req.phone, contactEmail: req.email,
    }, deps.now());
    return { bookingId, studentId };
  });
}

/** Runs a job now and waits, or hands it to deps.defer. */
export async function runAfter(deps: SubmitDeps, job: () => Promise<unknown>): Promise<void> {
  const safe = () => job().catch(e => console.error(`booking: an after-booking step failed: ${(e as { code?: string }).code ?? (e as Error).message}`));
  if (deps.defer) deps.defer(safe);
  else await safe();
}

export async function submitBooking(deps: SubmitDeps, req: BookingRequest, files: File[], session: Session | null, ip: string): Promise<SubmitResult> {
  const { db } = deps;
  const now = deps.now();
  if (!allow(db, `book-ip:${ip}`, 30, HOUR, now) || !allow(db, `book-email:${req.email}`, 10, HOUR, now)) return { kind: 'refused', code: 'too-many' };
  for (const expired of expireHolds(db, now)) await trashFiles(deps, expired.fileIds);

  const own = studentsForEmail(db, req.email);
  const signedIn = session?.kind === 'family' && session.email === req.email;

  /** The tutors this request may go to: the family's pick, when it is one they may book with. */
  const picked = (ids: number[]) => (req.tutorId == null ? ids : ids.filter(id => id === req.tutorId));

  if (!signedIn && own.length > 0) {
    const mine = picked(candidateTutors(db, { email: req.email }));
    if (req.tutorId != null && !mine.length) return { kind: 'refused', code: 'other-tutor' };
    const tutorId = await tutorFor(deps, mine, req.start, req.end);
    if (tutorId === null) return { kind: 'refused', code: 'not-offered' };
    const taken = await takeFiles(deps, files);
    const hold = createHold(db, { email: req.email, tutorId, start: req.start, end: req.end, request: req, fileIds: taken.ids }, deps.now());
    if (hold === 'too-many' || hold === 'taken') {
      await trashFiles(deps, taken.ids);
      return hold === 'taken' ? { kind: 'taken' } : { kind: 'refused', code: 'too-many-holds' };
    }
    const expires = db.prepare('SELECT expires_at FROM booking_holds WHERE id = ?').get(hold.holdId) as { expires_at: string };
    const tutor = db.prepare('SELECT name FROM tutors WHERE id = ?').get(tutorId) as { name: string };
    const facts = {
      studentName: `${req.firstName} ${req.lastName}`, tutorName: tutor.name, start: req.start, minutes: req.minutes,
      place: lessonPlace(req.mode, readTutorCalendar(db, tutorId)?.meetUrl ?? null), topic: topicTitle(deps.master, req.topicKey, req.topicOther),
    };
    try {
      if (!deps.mailer) throw new Error('no mailer');
      await deps.mailer.send(holdConfirmEmail(req.email, facts, `${deps.siteUrl}/book/confirm?t=${hold.token}`, expires.expires_at));
    } catch (e) {
      // Nobody can confirm a hold whose email never went out: free the time at once instead of blocking it for a day.
      console.error(`booking: the hold email failed: ${(e as { code?: string }).code ?? 'error'}`);
      cancelHold(db, hold.holdId);
      await trashFiles(deps, taken.ids);
      return { kind: 'refused', code: 'mail' };
    }
    return { kind: 'held', notSaved: taken.notSaved };
  }

  let existing: number | null = null;
  let candidates: number[];
  if (signedIn) {
    if (typeof req.forStudent === 'number' && own.some(s => s.id === req.forStudent)) {
      existing = req.forStudent;
      candidates = candidateTutors(db, { studentId: existing });
    } else if (req.forStudent === 'new' || (req.forStudent === null && own.length === 0)) {
      candidates = candidateTutors(db, { email: req.email });
    } else {
      return { kind: 'refused', code: 'not-offered' };
    }
  } else {
    candidates = candidateTutors(db, null);
  }

  const mine = picked(candidates);
  if (req.tutorId != null && !mine.length) return { kind: 'refused', code: 'other-tutor' };
  const tutorId = await tutorFor(deps, mine, req.start, req.end);
  if (tutorId === null) return { kind: 'refused', code: 'not-offered' };
  const taken = await takeFiles(deps, files);
  const booked = bookInTransaction(deps, req, tutorId, existing);
  if (!booked) {
    await trashFiles(deps, taken.ids);
    return { kind: 'taken' };
  }
  let filesMissing = taken.notSaved.length;
  await runAfter(deps, async () => { filesMissing = (await afterBooking(deps, booked.bookingId, taken.ids, taken.notSaved)).filesMissing; });
  return { kind: 'booked', bookingId: booked.bookingId, studentId: booked.studentId, filesMissing, notSaved: taken.notSaved };
}

export { lessonFacts };
