/**
 * The dashboard's review list: what needs the tutor. Failed background jobs and files that changed or vanished in
 * Drive. A tutor sees their own students' items; the owner sees everything, and alone sees items with no student.
 * Plan 5 adds 'homework-approval' and 'answers-to-mark'.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { Tutor } from '../accounts.ts';
import { teaches } from '../files/serve.ts';
import { getJob } from '../jobs/queue.ts';

export type ReviewItem =
  | { kind: 'job-failed'; jobId: number; jobKind: string; studentId: number | null; studentName: string | null; text: string; at: string }
  | { kind: 'file-issue'; fileId: number; problem: 'missing' | 'changed'; fileName: string; studentName: string | null; text: string; at: string };

export const JOB_FAILED_TEXT: Readonly<Record<string, string>> = Object.freeze({
  'report.notes': 'הדף מהשיעור לא נשמר ב־Drive. הדיווח והסימונים במפה כן נשמרו.',
  'report.games': 'משחקי התרגול מהשיעור לא נוצרו.',
  'report.homework': 'טיוטת שיעורי הבית מהשיעור לא נוצרה.',
});
export const JOB_FAILED_FALLBACK = 'פעולה ברקע לא הושלמה.';

/**
 * The file issue line, split around the file name so a page can wrap the name in <bdi>.
 * In `text` the name sits between Unicode isolates (FSI … PDI), the plain-text form of <bdi>.
 */
export const FILE_ISSUE_TEXT: Readonly<Record<'missing' | 'changed', readonly [string, string]>> = Object.freeze({
  changed: ['הקובץ ', ' שונה ב־Drive מחוץ לאתר, ולכן אנחנו לא מציגים אותו.'] as const,
  missing: ['הקובץ ', ' נמחק מ־Drive, ולכן אנחנו לא מציגים אותו.'] as const,
});

const name = (first: string | null, last: string | null) => (first === null ? null : `${first} ${last}`);

/** SQL for "this row's student is one the tutor teaches": their own student, or one they have a lesson with. */
const visible = (tutor: Tutor, studentCol: string) => (tutor.role === 'owner' ? '1 = 1'
  : `${studentCol} IN (SELECT id FROM students WHERE tutor_id = ?1 UNION SELECT student_id FROM bookings WHERE tutor_id = ?1)`);
const args = (tutor: Tutor) => (tutor.role === 'owner' ? [] : [tutor.id]);

export function reviewList(db: DatabaseSync, tutor: Tutor): ReviewItem[] {
  const jobs = (db.prepare(`SELECT j.id, j.kind, j.student_id, j.updated_at, s.first_name, s.last_name FROM jobs j
    LEFT JOIN students s ON s.id = j.student_id WHERE j.state = 'failed' AND ${visible(tutor, 'j.student_id')}`).all(...args(tutor)) as
    { id: number; kind: string; student_id: number | null; updated_at: string; first_name: string | null; last_name: string | null }[])
    .map((r): ReviewItem => ({
      kind: 'job-failed', jobId: Number(r.id), jobKind: r.kind, studentId: r.student_id === null ? null : Number(r.student_id),
      studentName: name(r.first_name, r.last_name), text: JOB_FAILED_TEXT[r.kind] ?? JOB_FAILED_FALLBACK, at: r.updated_at,
    }));
  const files = (db.prepare(`SELECT i.id AS issue_id, i.file_id, i.problem, i.found_at, f.name, s.first_name, s.last_name FROM drive_issues i
    JOIN drive_files f ON f.id = i.file_id LEFT JOIN students s ON s.id = f.student_id
    WHERE i.resolved_at IS NULL AND ${visible(tutor, 'f.student_id')}`).all(...args(tutor)) as
    { issue_id: number; file_id: number; problem: 'missing' | 'changed'; found_at: string; name: string; first_name: string | null; last_name: string | null }[])
    .map((r): ReviewItem => {
      const [before, after] = FILE_ISSUE_TEXT[r.problem];
      return {
        kind: 'file-issue', fileId: Number(r.file_id), problem: r.problem, fileName: r.name, studentName: name(r.first_name, r.last_name),
        text: `${before}\u2068${r.name}\u2069${after}`, at: r.found_at,
      };
    });
  return [...jobs, ...files].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}

/** A failed job the tutor may send back to the queue: for a student they teach, or any for the owner. */
export function canRetryJob(db: DatabaseSync, tutor: Tutor, jobId: number): boolean {
  const job = getJob(db, jobId);
  if (!job || job.state !== 'failed') return false;
  if (tutor.role === 'owner') return true;
  if (job.studentId === null) return false;
  return teaches(db, tutor.id, job.studentId);
}
