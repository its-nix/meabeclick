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
import { BOOKING_FILES } from '../../../../src/lib/booking-files.ts';
import { afterBooking, lessonFacts } from './after.ts';
import { candidateTutors, tutorFor, type SlotDeps } from './availability.ts';
import { holdConfirmEmail } from './emails.ts';
import type { BookingRequest } from './request.ts';
import { safeFileName, sniffBookingFile } from './sniff.ts';
import { createHold, expireHolds, insertBooking, slotTaken } from './store.ts';
import { lessonPlace } from '../../../../src/lib/lesson-mode.ts';
import { readTutorCalendar } from './tutor-calendar.ts';
import { topicTitle } from './request.ts';

export interface SubmitDeps extends SlotDeps {
  master: MasterTree; drive: DriveApi | null; mailer: Mailer | null;
  calendar: { insert: (calendarId: string, event: object) => Promise<string> } | null; siteUrl: string;
}

export type SubmitResult =
  | { kind: 'booked'; bookingId: number; studentId: number; filesMissing: number }
  | { kind: 'held'; emailed: boolean }
  | { kind: 'taken' }
  | { kind: 'refused'; code: 'not-offered' | 'too-many-holds' | 'too-many' | 'files' };

const HOUR = 3600_000;

export async function trashFiles(deps: SubmitDeps, ids: number[]): Promise<void> {
  if (!deps.drive) return;
  for (const id of ids) {
    await trashStoredFile(deps.db, deps.drive, id, deps.now()).catch(e => console.error(`booking: could not trash a file: ${(e as { code?: string }).code ?? 'error'}`));
  }
}

/** Checks every file by its bytes first; then stores the accepted ones in the inbox. Null when any is refused. */
async function takeFiles(deps: SubmitDeps, files: File[]): Promise<{ ids: number[]; missing: number } | null> {
  if (files.length > BOOKING_FILES.maxFiles) return null;
  const checked: { file: File; bytes: Uint8Array; ext: string; mime: string }[] = [];
  for (const file of files) {
    if (file.size === 0 || file.size > BOOKING_FILES.maxBytes) return null;
    const bytes = new Uint8Array(await file.arrayBuffer());
    const sniffed = sniffBookingFile(bytes);
    if (!sniffed) return null;
    checked.push({ file, bytes, ext: sniffed.extension, mime: sniffed.mime });
  }
  if (!deps.drive) return { ids: [], missing: checked.length };
  const ids: number[] = [];
  let missing = 0;
  for (const c of checked) {
    try {
      const stored = await storeFile(deps.db, deps.drive, {
        folderKey: 'inbox/booking-files', name: safeFileName(c.file.name, c.ext), kind: 'family-file', mimeType: c.mime, bytes: c.bytes, studentId: null,
      }, deps.now());
      ids.push(stored.id);
    } catch (e) {
      missing++;
      console.error(`booking: a file did not reach Drive: ${(e as { code?: string }).code ?? 'error'}`);
    }
  }
  return { ids, missing };
}

/**
 * Inside a transaction: the student for this request (a new one, or the chosen one brought up to date), then the
 * booking and its charge. Null when the slot was taken meanwhile.
 */
export function bookInTransaction(
  deps: SubmitDeps, req: BookingRequest, tutorId: number, existing: number | null, exceptHoldId?: number,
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
      if (s.grade !== req.grade || JSON.stringify(s.levels) !== JSON.stringify(req.levels)) setStudentGrade(db, studentId, req.grade, req.levels);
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

export async function submitBooking(deps: SubmitDeps, req: BookingRequest, files: File[], session: Session | null, ip: string): Promise<SubmitResult> {
  const { db } = deps;
  const now = deps.now();
  if (!allow(db, `book-ip:${ip}`, 30, HOUR, now) || !allow(db, `book-email:${req.email}`, 10, HOUR, now)) return { kind: 'refused', code: 'too-many' };
  for (const expired of expireHolds(db, now)) await trashFiles(deps, expired.fileIds);

  const taken = await takeFiles(deps, files);
  if (!taken) return { kind: 'refused', code: 'files' };
  const refuse = async (r: SubmitResult): Promise<SubmitResult> => {
    await trashFiles(deps, taken.ids);
    return r;
  };

  const own = studentsForEmail(db, req.email);
  const signedIn = session?.kind === 'family' && session.email === req.email;

  if (!signedIn && own.length > 0) {
    const tutorId = await tutorFor(deps, candidateTutors(db, { email: req.email }), req.start, req.end);
    if (tutorId === null) return refuse({ kind: 'refused', code: 'not-offered' });
    const { files: _f, ...request } = { ...req, files: undefined };
    void _f;
    const hold = createHold(db, { email: req.email, tutorId, start: req.start, end: req.end, request, fileIds: taken.ids }, deps.now());
    if (hold === 'too-many') return refuse({ kind: 'refused', code: 'too-many-holds' });
    if (hold === 'taken') return refuse({ kind: 'taken' });
    const expires = db.prepare('SELECT expires_at FROM booking_holds WHERE id = ?').get(hold.holdId) as { expires_at: string };
    let emailed = false;
    if (deps.mailer) {
      const tutor = db.prepare('SELECT name FROM tutors WHERE id = ?').get(tutorId) as { name: string };
      const facts = {
        studentName: `${req.firstName} ${req.lastName}`, tutorName: tutor.name, start: req.start, minutes: req.minutes,
        place: lessonPlace(req.mode, readTutorCalendar(db, tutorId)?.meetUrl ?? null), topic: topicTitle(deps.master, req.topicKey, req.topicOther),
      };
      try {
        await deps.mailer.send(holdConfirmEmail(req.email, facts, `${deps.siteUrl}/book/confirm?t=${hold.token}`, expires.expires_at));
        emailed = true;
      } catch (e) {
        console.error(`booking: the hold email failed: ${(e as { code?: string }).code ?? 'error'}`);
      }
    }
    return { kind: 'held', emailed };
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
      return refuse({ kind: 'refused', code: 'not-offered' });
    }
  } else {
    candidates = candidateTutors(db, null);
  }

  const tutorId = await tutorFor(deps, candidates, req.start, req.end);
  if (tutorId === null) return refuse({ kind: 'refused', code: 'not-offered' });
  const booked = bookInTransaction(deps, req, tutorId, existing);
  if (!booked) return refuse({ kind: 'taken' });
  const after = await afterBooking(deps, booked.bookingId, taken.ids, taken.missing);
  return { kind: 'booked', bookingId: booked.bookingId, studentId: booked.studentId, filesMissing: after.filesMissing };
}

export { lessonFacts };
