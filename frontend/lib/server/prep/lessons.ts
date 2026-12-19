/** The tutor dashboard's lesson lists: upcoming lessons with their prep card, and lessons still waiting for a report. */
import type { DatabaseSync } from 'node:sqlite';
import type { MasterTree } from '../../tree/master.ts';
import { getBooking, type Booking } from '../booking/store.ts';
import { lessonTopic, prepPrompt } from './prompt.ts';

export interface LessonRow { bookingId: number; studentId: number; studentName: string; start: string; end: string; minutes: number; topic: string }
export interface PrepCard extends LessonRow { projectName: string; prompt: string; files: { id: number; name: string; size: number }[] }

const WAITING_DAYS = 30;

function lessonRow(db: DatabaseSync, master: MasterTree, b: Booking): LessonRow {
  const s = db.prepare('SELECT first_name, last_name FROM students WHERE id = ?').get(b.studentId) as { first_name: string; last_name: string };
  return {
    bookingId: b.id, studentId: b.studentId, studentName: `${s.first_name} ${s.last_name}`,
    start: b.start, end: b.end, minutes: b.minutes, topic: lessonTopic(master, b),
  };
}

const bookingsFor = (db: DatabaseSync, sql: string, ...args: (string | number)[]): Booking[] =>
  (db.prepare(sql).all(...args) as { id: number }[]).map(r => getBooking(db, Number(r.id))!);

/** The family's files for the lesson: untrashed rows in its family-files folder, by id. */
export function familyFiles(db: DatabaseSync, booking: Booking): { id: number; name: string; size: number }[] {
  const key = `students/s${booking.studentId}/lessons/b${booking.id}/family-files`;
  return (db.prepare(`SELECT id, name, size FROM drive_files WHERE folder_key = ? AND kind = 'family-file' AND trashed_at IS NULL ORDER BY id`)
    .all(key) as { id: number; name: string; size: number }[]).map(r => ({ id: Number(r.id), name: r.name, size: Number(r.size) }));
}

/** The tutor's own booked lessons that have not ended, soonest first, each with its prep card. */
export function upcomingLessons(db: DatabaseSync, master: MasterTree, tutorId: number, now: Date): PrepCard[] {
  return bookingsFor(db, `SELECT id FROM bookings WHERE tutor_id = ? AND status = 'booked' AND history_only = 0 AND "end" > ? ORDER BY start, id`, tutorId, now.toISOString())
    .map(b => {
      const row = lessonRow(db, master, b);
      return { ...row, projectName: row.studentName, prompt: prepPrompt(db, master, b.id), files: familyFiles(db, b) };
    });
}

/** The tutor's own booked lessons that ended in the last 30 days and have no report, oldest first. */
export function reportsWaiting(db: DatabaseSync, master: MasterTree, tutorId: number, now: Date): LessonRow[] {
  const since = new Date(now.getTime() - WAITING_DAYS * 86_400_000).toISOString();
  return bookingsFor(db, `SELECT b.id FROM bookings b WHERE b.tutor_id = ? AND b.status = 'booked' AND b.history_only = 0 AND b."end" <= ? AND b."end" >= ?
    AND NOT EXISTS (SELECT 1 FROM lesson_reports r WHERE r.booking_id = b.id) ORDER BY b.start, b.id`, tutorId, now.toISOString(), since)
    .map(b => lessonRow(db, master, b));
}
