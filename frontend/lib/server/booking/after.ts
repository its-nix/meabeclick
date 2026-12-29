/**
 * What follows a committed booking, in order: Drive folders and files, the lesson agent's event, the calendar
 * event, the emails.
 * Each step can fail on its own; the booking always stays. Logs carry no names or emails.
 */
import { getStudent } from '../accounts.ts';
import { queueAgentEvent } from '../agent/events.ts';
import { issueSentLink } from '../auth/links.ts';
import { ensureFolders } from '../drive/folders.ts';
import { getStoredFile, moveStoredFile } from '../drive/files.ts';
import { lessonFolders, studentFolders } from '../drive/layout.ts';
import { lessonWhen } from '../../shared/dates.ts';
import { lessonPlace } from '../../shared/lesson-mode.ts';
import type { SubmitDeps } from './submit.ts';
import { familyBookedEmail, tutorBookedEmail, type LessonFacts } from './emails.ts';
import { bookingEvent } from './event.ts';
import { gradeLabel, topicTitle } from './request.ts';
import { getBooking, markCalendar, type Booking } from './store.ts';
import { readTutorCalendar } from './tutor-calendar.ts';

const why = (e: unknown) => (e as { code?: string }).code ?? (e instanceof Error ? e.message.slice(0, 120) : 'error');

/** What the calendar step needs; the dashboard's retry passes the same. */
export type CalendarDeps = Pick<SubmitDeps, 'db' | 'master' | 'calendar' | 'now'>;

/** The facts every booking email shows. */
export function lessonFacts(deps: Pick<SubmitDeps, 'db' | 'master'>, b: Booking): LessonFacts {
  const s = getStudent(deps.db, b.studentId)!;
  const tutor = deps.db.prepare('SELECT name FROM tutors WHERE id = ?').get(b.tutorId) as { name: string };
  const settings = readTutorCalendar(deps.db, b.tutorId);
  return {
    studentName: `${s.firstName} ${s.lastName}`, tutorName: tutor.name, start: b.start, minutes: b.minutes,
    place: lessonPlace(b.mode, settings?.meetUrl ?? null), topic: topicTitle(deps.master, b.topicKey, b.topicOther),
  };
}

/** Writes the lesson into the tutor's lesson calendar and records the event, or the failure to add it by hand. */
export async function writeLessonEvent(deps: CalendarDeps, b: Booking): Promise<boolean> {
  const { db } = deps;
  const now = deps.now();
  const s = getStudent(db, b.studentId)!;
  const facts = lessonFacts(deps, b);
  const settings = readTutorCalendar(db, b.tutorId);
  if (deps.calendar && settings?.calendarId) {
    try {
      const event = bookingEvent({
        name: facts.studentName, subject: facts.topic, request: b.note, level: gradeLabel(s.grade, s.levels),
        phone: b.phone, email: b.contactEmail, start: b.start, end: b.end, durationMin: b.minutes,
      }, facts.place);
      const eventId = await deps.calendar.insert(settings.calendarId, event);
      markCalendar(db, b.id, { calendarId: settings.calendarId, eventId }, now);
      return true;
    } catch (e) {
      markCalendar(db, b.id, { error: why(e) }, now);
      console.error(`booking ${b.id}: the calendar write failed: ${why(e)}`);
      return false;
    }
  }
  markCalendar(db, b.id, { error: deps.calendar ? 'no calendar id' : 'no service account' }, now);
  return false;
}

/** notSaved: the names of files that never reached Drive at submit time. */
export async function afterBooking(deps: SubmitDeps, bookingId: number, fileIds: number[], notSaved: string[] = []): Promise<{ filesMissing: number; inCalendar: boolean }> {
  const { db } = deps;
  const now = deps.now();
  const b = getBooking(db, bookingId);
  if (!b) throw new Error(`no booking ${bookingId}`);
  const s = getStudent(db, b.studentId)!;

  const missing = [...notSaved];
  const nameOf = (id: number) => getStoredFile(db, id)?.name ?? 'קובץ';
  if (deps.drive) {
    try {
      const target = await ensureFolders(db, deps.drive, [
        ...studentFolders({ id: s.id, firstName: s.firstName, lastName: s.lastName }),
        ...lessonFolders(s.id, b.id, lessonWhen(b.start).date),
      ], now);
      void target;
      const key = `students/s${s.id}/lessons/b${b.id}/family-files`;
      for (const id of fileIds) {
        try {
          await moveStoredFile(db, deps.drive, id, key, s.id);
        } catch (e) {
          missing.push(nameOf(id));
          console.error(`booking ${b.id}: a file did not reach the lesson folder: ${why(e)}`);
        }
      }
    } catch (e) {
      missing.push(...fileIds.map(nameOf));
      console.error(`booking ${b.id}: Drive folders failed: ${why(e)}`);
    }
  } else {
    missing.push(...fileIds.map(nameOf));
  }
  const filesMissing = missing.length;
  // Only now: the event lists the files that are in the lesson folder.
  queueAgentEvent(db, 'booked', b.id, now);

  const facts = lessonFacts(deps, b);
  const inCalendar = await writeLessonEvent(deps, b);

  if (deps.mailer) {
    const tutor = db.prepare('SELECT email FROM tutors WHERE id = ?').get(b.tutorId) as { email: string };
    const names = fileIds.map(nameOf).filter(n => !missing.includes(n));
    const mails = [
      () => familyBookedEmail(b.contactEmail, facts, `${deps.siteUrl}/signin/link?t=${issueSentLink(db, s.id, b.contactEmail, now)}`, filesMissing),
      () => tutorBookedEmail(tutor.email, {
        ...facts, phone: b.phone, contactEmail: b.contactEmail, note: b.note, grade: gradeLabel(s.grade, s.levels), inCalendar, files: names, missing,
      }),
    ];
    for (const make of mails) {
      try {
        await deps.mailer.send(make());
      } catch (e) {
        console.error(`booking ${b.id}: an email failed: ${why(e)}`);
      }
    }
  }
  return { filesMissing, inCalendar };
}
