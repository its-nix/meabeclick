/** Call after the dashboard session guard. Legacy dashboard logins are owner-only. */
export function reportTeacherFilter(locals: { authenticated: boolean; tutor?: { role: 'owner' | 'tutor'; teacherId: number } | null }): number | null {
  return locals.tutor && locals.tutor.role !== 'owner' ? locals.tutor.teacherId : null;
}

/** Predicate for bookings_v2 aliased as b. Bind the authenticated teacher filter twice.
 * Historical rows without a teacher may use only their own learner's linked enrollment. */
export const BOOKING_TEACHER_SCOPE = `(? IS NULL OR COALESCE(b.teacher_id, (
  SELECT e.teacher_id FROM enrollments e WHERE e.id = b.enrollment_id AND e.student_id = b.student_id
)) = ?)`;
