/** A tutor's students: who they may see (ruling R7), the dashboard's student search, and a manual color override. */
import type { DatabaseSync } from 'node:sqlite';
import type { Level, MasterTree } from '../../tree/master.ts';
import { scopeLabel } from '../../tree/scope-label.ts';
import type { Tutor } from '../accounts.ts';
import { teaches } from '../files/serve.ts';
import { recordTreeEvents } from '../tree-store.ts';
import { israelDay } from '../../shared/dates.ts';

/** The owner sees everyone; a tutor sees the students they teach or have a lesson with. */
export function canSeeStudent(db: DatabaseSync, tutor: Tutor, studentId: number): boolean {
  if (!db.prepare('SELECT 1 FROM students WHERE id = ?').get(studentId)) return false;
  return tutor.role === 'owner' || teaches(db, tutor.id, studentId);
}

/** nextLesson: the start of the soonest booked lesson that has not ended. */
export interface StudentRow { id: number; name: string; scope: string; nextLesson: string | null }

const fold = (s: string) => s.normalize('NFC').toLowerCase();

export function tutorStudents(db: DatabaseSync, tutor: Tutor, query: string, now: Date): StudentRow[] {
  const q = fold(typeof query === 'string' ? query.trim() : '').slice(0, 100);
  const rows = db.prepare(`
    SELECT s.id, s.first_name, s.last_name, s.grade, s.levels,
      (SELECT group_concat(e.email, ' ') FROM student_emails e WHERE e.student_id = s.id) AS emails,
      (SELECT MIN(b.start) FROM bookings b WHERE b.student_id = s.id AND b.status = 'booked' AND b.history_only = 0 AND b."end" > :now) AS next_lesson
    FROM students s`).all({ now: now.toISOString() }) as {
    id: number; first_name: string; last_name: string; grade: number; levels: string; emails: string | null; next_lesson: string | null;
  }[];
  return rows
    .filter(r => tutor.role === 'owner' || teaches(db, tutor.id, Number(r.id)))
    .map(r => ({ r, name: `${r.first_name} ${r.last_name}` }))
    .filter(({ r, name }) => q === '' || fold(name).includes(q) || (r.emails ?? '').split(' ').some(e => fold(e).includes(q)))
    .sort((a, b) => a.name.localeCompare(b.name, 'he'))
    .map(({ r, name }) => ({
      id: Number(r.id), name, scope: scopeLabel({ grade: Number(r.grade), levels: JSON.parse(r.levels) as Level[] }), nextLesson: r.next_lesson,
    }));
}

export interface CancellableLesson { bookingId: number; start: string; minutes: number }

/**
 * A student's lessons the tutor may cancel: booked, not taught (no report), today in Israel or later. A tutor sees
 * their own lessons; the owner sees every tutor's. Oldest first.
 */
export function cancellableLessons(db: DatabaseSync, tutor: Tutor, studentId: number, now: Date): CancellableLesson[] {
  const today = israelDay(now.toISOString());
  // Israel is at most 3 hours ahead of UTC, so a day back covers every lesson that starts today there.
  const since = new Date(now.getTime() - 86_400_000).toISOString();
  const rows = db.prepare(`SELECT b.id, b.start, b.minutes, b.tutor_id FROM bookings b
    WHERE b.student_id = ? AND b.status = 'booked' AND b.history_only = 0 AND b.start >= ?
      AND NOT EXISTS (SELECT 1 FROM lesson_reports r WHERE r.booking_id = b.id)
    ORDER BY b.start, b.id`).all(studentId, since) as { id: number; start: string; minutes: number; tutor_id: number }[];
  return rows
    .filter(r => (tutor.role === 'owner' || Number(r.tutor_id) === tutor.id) && israelDay(r.start) >= today)
    .map(r => ({ bookingId: Number(r.id), start: r.start, minutes: Number(r.minutes) }));
}

export type OverrideResult = 'saved' | 'forbidden' | 'not-found' | 'invalid';
const OVERRIDE_COLORS = new Set(['green', 'yellow', 'red', 'white']);

/** One tap, one override event. Gray comes only from the grade rule, so it cannot be set by hand (ruling R8). */
export function overrideNode(
  db: DatabaseSync, master: MasterTree, tutor: Tutor, a: { studentId: number; node: unknown; color: unknown }, now: Date,
): OverrideResult {
  if (!db.prepare('SELECT 1 FROM student_trees WHERE student_id = ?').get(a.studentId)) return 'not-found';
  if (!canSeeStudent(db, tutor, a.studentId)) return 'forbidden';
  if (typeof a.color !== 'string' || !OVERRIDE_COLORS.has(a.color) || typeof a.node !== 'string') return 'invalid';
  const node = a.node;
  if (!master.topics.some(t => t.key === node || t.skills.some(s => s.key === node))) return 'invalid';
  recordTreeEvents(db, a.studentId, master, [{
    nodeKey: node, color: a.color as 'green' | 'yellow' | 'red' | 'white', source: 'override', actorTutorId: tutor.id, ref: null, at: now.toISOString(),
  }]);
  return 'saved';
}
