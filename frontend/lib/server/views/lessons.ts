/** The family's שיעורים tab: lessons still ahead, and past ones with their note and the PDF from the lesson. */
import type { DatabaseSync } from 'node:sqlite';
import type { MasterTree } from '../../tree/master.ts';
import { lessonTopic } from '../prep/prompt.ts';

export interface FamilyLesson {
  bookingId: number; start: string; minutes: number; topic: string; tutorName: string;
  report: null | { note: string; notesFileId: number | null };
}

/** upcoming: booked, not ended, soonest first. past: booked and ended, newest first. Cancelled lessons are left out. */
export function familyLessons(db: DatabaseSync, master: MasterTree, studentId: number, now: Date): { upcoming: FamilyLesson[]; past: FamilyLesson[] } {
  const rows = db.prepare(`
    SELECT b.id, b.start, b."end", b.minutes, b.topic_key, b.topic_other, t.name AS tutor_name,
           r.id AS report_id, r.note, r.notes_file_id
    FROM bookings b JOIN tutors t ON t.id = b.tutor_id LEFT JOIN lesson_reports r ON r.booking_id = b.id
    WHERE b.student_id = ? AND b.status = 'booked' ORDER BY b.start, b.id`).all(studentId) as {
    id: number; start: string; end: string; minutes: number; topic_key: string | null; topic_other: string | null; tutor_name: string;
    report_id: number | null; note: string | null; notes_file_id: number | null;
  }[];
  const at = now.toISOString();
  const upcoming: FamilyLesson[] = [], past: FamilyLesson[] = [];
  for (const r of rows) {
    const lesson: FamilyLesson = {
      bookingId: Number(r.id), start: r.start, minutes: Number(r.minutes),
      topic: lessonTopic(master, { topicKey: r.topic_key, topicOther: r.topic_other }), tutorName: r.tutor_name,
      report: r.report_id === null ? null : { note: r.note ?? '', notesFileId: r.notes_file_id === null ? null : Number(r.notes_file_id) },
    };
    (r.end > at ? upcoming : past).push(lesson);
  }
  return { upcoming, past: past.reverse() };
}
