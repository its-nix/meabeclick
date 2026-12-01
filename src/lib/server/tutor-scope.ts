import { BOOKING_ASSIGNED_TEACHER, BOOKING_TEACHER_SCOPE } from './booking-scope.ts';
export { BOOKING_TEACHER_SCOPE } from './booking-scope.ts';
import type { TutorIdentity } from './auth.ts';
import { handle } from './db.ts';
import { enrollmentsForStudent, getStudentByCode, roster, studentsForAccount } from './entities.ts';

export function teacherFilter(tutor: TutorIdentity): number | null {
  return tutor.role === 'owner' ? null : tutor.teacherId;
}

export function canAccessStudent(tutor: TutorIdentity, studentIdOrCode: number | string): boolean {
  const column = typeof studentIdOrCode === 'number' ? 'id' : 'code';
  const teacherId = teacherFilter(tutor);
  return !!handle().prepare(`
    SELECT 1 FROM students_v2 s WHERE s.${column} = ?
    AND (? IS NULL OR EXISTS (
      SELECT 1 FROM enrollments e WHERE e.student_id = s.id AND e.teacher_id = ?
    ))
  `).get(studentIdOrCode, teacherId, teacherId);
}

export function scopedRoster(tutor: TutorIdentity) {
  return roster(teacherFilter(tutor));
}

/** The enrollments a tutor may plan for: all of them for the owner, otherwise
 *  only those taught by her. A learner's other subjects are not hers to see. */
export function scopedEnrollments(tutor: TutorIdentity, studentId: number) {
  const teacherId = teacherFilter(tutor);
  return enrollmentsForStudent(studentId).filter(e => teacherId === null || e.teacher_id === teacherId);
}

export function scopedStudent(tutor: TutorIdentity, code: string) {
  const student = getStudentByCode(code);
  return student && (tutor.role === 'owner' || canAccessStudent(tutor, student.id)) ? student : null;
}

/** An account credential opens every child's portal. */
export function canAccessAccount(tutor: TutorIdentity, accountId: number): boolean {
  if (tutor.role === 'owner') return true;
  const students = studentsForAccount(accountId);
  return students.length > 0 && students.every(s => canAccessStudent(tutor, s.id));
}

/** A child link opens family-visible history for every subject and booking. */
export function canIssueStudentLink(tutor: TutorIdentity, studentId: number): boolean {
  if (tutor.role === 'owner') return true;
  const enrollments = enrollmentsForStudent(studentId);
  return enrollments.length > 0 && enrollments.every(e => e.teacher_id === tutor.teacherId)
    && !handle().prepare(`SELECT 1 FROM bookings_v2 b WHERE b.student_id=?
      AND ${BOOKING_ASSIGNED_TEACHER} IS NOT ? LIMIT 1`).get(studentId,tutor.teacherId);
}

export function canAccessBooking(tutor: TutorIdentity, bookingId: number): boolean {
  if (!Number.isSafeInteger(bookingId) || bookingId < 1) return false;
  const teacherId = teacherFilter(tutor);
  return !!handle().prepare(`SELECT 1 FROM bookings_v2 b WHERE b.id = ? AND ${BOOKING_TEACHER_SCOPE}`)
    .get(bookingId, teacherId, teacherId);
}
