/** Predicate for bookings_v2 aliased as b. Bind the authenticated teacher filter twice.
 * Historical rows without a teacher may use only their own learner's linked enrollment. */
export const BOOKING_TEACHER_SCOPE = `(? IS NULL OR COALESCE(b.teacher_id, (
  SELECT e.teacher_id FROM enrollments e WHERE e.id = b.enrollment_id AND e.student_id = b.student_id
)) = ?)`;
