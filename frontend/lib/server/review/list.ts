/**
 * The dashboard's review list: what needs the tutor. Failed background jobs and files that changed or vanished in
 * Drive, lessons the agent has not prepared, homework waiting for approval, submitted homework to mark, and practice that was dropped. A tutor sees
 * their own students' items; the owner sees everything, and alone sees items with no student. A library version
 * file has no student of its own: it belongs to the student its item was made for.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { Tutor } from '../accounts.ts';
import { lessonsNotReady } from '../agent/events.ts';
import { teaches } from '../files/serve.ts';
import { getJob } from '../jobs/queue.ts';

export type ReviewItem =
  | { kind: 'job-failed'; jobId: number; jobKind: string; studentId: number | null; studentName: string | null; text: string; at: string }
  | { kind: 'file-issue'; fileId: number; problem: 'missing' | 'changed'; fileName: string; studentName: string | null; text: string; at: string }
  | { kind: 'homework-approval'; itemId: number; studentId: number; studentName: string; title: string; questionCount: number; text: string; at: string }
  | { kind: 'answers-to-mark'; assignmentId: number; studentId: number; studentName: string; title: string; text: string; at: string }
  | { kind: 'lesson-not-ready'; bookingId: number; studentId: number; studentName: string; text: string; at: string }
  | { kind: 'practice-dropped'; noticeId: number; studentId: number; studentName: string; what: 'game' | 'cards' | 'homework'; text: string; at: string };

export const JOB_FAILED_TEXT: Readonly<Record<string, string>> = Object.freeze({
  'report.notes': 'הדף מהשיעור לא נשמר ב־Drive. הדיווח והסימונים במפה כן נשמרו.',
  'report.games': 'משחקי התרגול מהשיעור לא נוצרו.',
  'report.homework': 'טיוטת שיעורי הבית מהשיעור לא נוצרה.',
  'practice.game': 'משחק תרגול מהשיעור לא נוצר.',
  'report.cards': 'הכרטיסיות מהשיעור לא נוצרו.',
  'homework.mail': 'המייל למשפחה על שיעורי הבית לא נשלח. שיעורי הבית כן מופיעים בדף האישי.',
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
/** A name inside `text`, between Unicode isolates (FSI … PDI), the plain-text form of <bdi>. */
const isolated = (n: string) => `\u2068${n}\u2069`;

export const PRACTICE_TEXT = Object.freeze({
  homeworkApproval: (student: string, questions: number) => `שיעורי בית מחכים לאישור: ${isolated(student)}, ${questions} שאלות.`,
  lessonNotReady: (student: string) => `השיעור של ${isolated(student)} עוד לא מוכן ב־T3 Code.`,
  answersToMark: (student: string) => `שיעורי בית הוגשו לבדיקה: ${isolated(student)}.`,
  gameDropped: (student: string) => `משחק תרגול בשביל ${isolated(student)} לא פורסם, כי התוכן שנוצר לא עבר את הבדיקה. המשפחה לא ראתה אותו.`,
  cardsDropped: (student: string) => `הכרטיסיות בשביל ${isolated(student)} לא פורסמו, כי התוכן שנוצר לא עבר את הבדיקה. המשפחה לא ראתה אותן.`,
  homeworkDropped: (student: string) => `טיוטת שיעורי הבית בשביל ${isolated(student)} לא נוצרה, כי התוכן שנוצר לא עבר את הבדיקה. המשפחה לא ראתה אותה.`,
});

/** SQL for "this row's student is one the tutor teaches": their own student, or one they have a lesson with. */
const visible = (tutor: Tutor, studentCol: string) => (tutor.role === 'owner' ? '1 = 1'
  : `${studentCol} IN (SELECT id FROM students WHERE tutor_id = ?1 UNION SELECT student_id FROM bookings WHERE tutor_id = ?1)`);
const args = (tutor: Tutor) => (tutor.role === 'owner' ? [] : [tutor.id]);

export function reviewList(db: DatabaseSync, tutor: Tutor, now: Date = new Date()): ReviewItem[] {
  const jobs = (db.prepare(`SELECT j.id, j.kind, j.student_id, j.updated_at, s.first_name, s.last_name FROM jobs j
    LEFT JOIN students s ON s.id = j.student_id WHERE j.state = 'failed' AND ${visible(tutor, 'j.student_id')}`).all(...args(tutor)) as
    { id: number; kind: string; student_id: number | null; updated_at: string; first_name: string | null; last_name: string | null }[])
    .map((r): ReviewItem => ({
      kind: 'job-failed', jobId: Number(r.id), jobKind: r.kind, studentId: r.student_id === null ? null : Number(r.student_id),
      studentName: name(r.first_name, r.last_name), text: JOB_FAILED_TEXT[r.kind] ?? JOB_FAILED_FALLBACK, at: r.updated_at,
    }));
  const files = (db.prepare(`SELECT i.id AS issue_id, i.file_id, i.problem, i.found_at, f.name, s.first_name, s.last_name FROM drive_issues i
    JOIN drive_files f ON f.id = i.file_id
    LEFT JOIN library_versions v ON v.file_id = f.id LEFT JOIN library_items li ON li.id = v.item_id
    LEFT JOIN students s ON s.id = COALESCE(f.student_id, li.made_for_student_id)
    WHERE i.resolved_at IS NULL AND ${visible(tutor, 'COALESCE(f.student_id, li.made_for_student_id)')}`).all(...args(tutor)) as
    { issue_id: number; file_id: number; problem: 'missing' | 'changed'; found_at: string; name: string; first_name: string | null; last_name: string | null }[])
    .map((r): ReviewItem => {
      const [before, after] = FILE_ISSUE_TEXT[r.problem];
      return {
        kind: 'file-issue', fileId: Number(r.file_id), problem: r.problem, fileName: r.name, studentName: name(r.first_name, r.last_name),
        text: `${before}${isolated(r.name)}${after}`, at: r.found_at,
      };
    });
  const notReady = lessonsNotReady(db, now).filter(l => tutor.role === 'owner' || teaches(db, tutor.id, l.studentId))
    .map((l): ReviewItem => ({ kind: 'lesson-not-ready', ...l, text: PRACTICE_TEXT.lessonNotReady(l.studentName) }));
  return [...jobs, ...files, ...notReady, ...practiceItems(db, tutor)].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}

type Named = { first_name: string; last_name: string };

/** Homework to approve, answers to mark and dropped practice, for the students the tutor teaches. */
function practiceItems(db: DatabaseSync, tutor: Tutor): ReviewItem[] {
  const drafts = (db.prepare(`SELECT li.id AS item_id, li.made_for_student_id AS student_id, v.title, v.question_count, v.created_at,
      s.first_name, s.last_name FROM library_items li
    JOIN library_versions v ON v.item_id = li.id AND v.version = (SELECT MAX(version) FROM library_versions WHERE item_id = li.id)
    JOIN students s ON s.id = li.made_for_student_id
    WHERE li.kind = 'homework' AND li.status = 'active' AND v.approved_at IS NULL AND ${visible(tutor, 'li.made_for_student_id')}`)
    .all(...args(tutor)) as ({ item_id: number; student_id: number; title: string; question_count: number | null; created_at: string } & Named)[])
    .map((r): ReviewItem => {
      const studentName = `${r.first_name} ${r.last_name}`, questionCount = Number(r.question_count ?? 0);
      return {
        kind: 'homework-approval', itemId: Number(r.item_id), studentId: Number(r.student_id), studentName, title: r.title, questionCount,
        text: PRACTICE_TEXT.homeworkApproval(studentName, questionCount), at: r.created_at,
      };
    });
  const submitted = (db.prepare(`SELECT a.id, a.student_id, a.submitted_at, v.title, s.first_name, s.last_name FROM assignments a
    JOIN library_versions v ON v.id = a.version_id JOIN students s ON s.id = a.student_id
    WHERE a.status = 'submitted' AND ${visible(tutor, 'a.student_id')} ORDER BY a.submitted_at, a.id`)
    .all(...args(tutor)) as ({ id: number; student_id: number; submitted_at: string; title: string } & Named)[])
    .map((r): ReviewItem => {
      const studentName = `${r.first_name} ${r.last_name}`;
      return {
        kind: 'answers-to-mark', assignmentId: Number(r.id), studentId: Number(r.student_id), studentName, title: r.title,
        text: PRACTICE_TEXT.answersToMark(studentName), at: r.submitted_at,
      };
    });
  const notices = (db.prepare(`SELECT n.id, n.slot, n.kind, n.student_id, n.created_at, s.first_name, s.last_name FROM practice_notices n
    JOIN students s ON s.id = n.student_id WHERE n.dismissed_at IS NULL AND ${visible(tutor, 'n.student_id')}`)
    .all(...args(tutor)) as ({ id: number; slot: string; kind: 'game-dropped' | 'homework-dropped'; student_id: number; created_at: string } & Named)[])
    .map((r): ReviewItem => {
      const studentName = `${r.first_name} ${r.last_name}`, what = r.kind === 'homework-dropped' ? 'homework' : r.slot.endsWith(':cards') ? 'cards' : 'game';
      return {
        kind: 'practice-dropped', noticeId: Number(r.id), studentId: Number(r.student_id), studentName, what,
        text: PRACTICE_TEXT[`${what}Dropped` as const](studentName), at: r.created_at,
      };
    });
  return [...drafts, ...submitted, ...notices];
}

/** Dismisses a dropped-practice notice the tutor can see. False when it is not theirs, unknown or already dismissed. */
export function dismissNotice(db: DatabaseSync, tutor: Tutor, noticeId: number, now: Date): boolean {
  if (!Number.isInteger(noticeId)) return false;
  const n = db.prepare('SELECT student_id FROM practice_notices WHERE id = ? AND dismissed_at IS NULL').get(noticeId) as { student_id: number } | undefined;
  if (!n) return false;
  if (tutor.role !== 'owner' && !teaches(db, tutor.id, Number(n.student_id))) return false;
  const r = db.prepare('UPDATE practice_notices SET dismissed_at = ?, dismissed_by = ? WHERE id = ? AND dismissed_at IS NULL')
    .run(now.toISOString(), tutor.id, noticeId);
  return Number(r.changes) === 1;
}

/** A failed job the tutor may send back to the queue: for a student they teach, or any for the owner. */
export function canRetryJob(db: DatabaseSync, tutor: Tutor, jobId: number): boolean {
  const job = getJob(db, jobId);
  if (!job || job.state !== 'failed') return false;
  if (tutor.role === 'owner') return true;
  if (job.studentId === null) return false;
  return teaches(db, tutor.id, job.studentId);
}
