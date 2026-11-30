/** Historical bookings can fall back only to their own learner's linked enrollment. */
export const BOOKING_ASSIGNED_TEACHER = `COALESCE(b.teacher_id, (
  SELECT e.teacher_id FROM enrollments e WHERE e.id = b.enrollment_id AND e.student_id = b.student_id
))`;

/** For bookings_v2 aliased as b. Bind the verified teacher filter twice. */
export const BOOKING_TEACHER_SCOPE = `(? IS NULL OR ${BOOKING_ASSIGNED_TEACHER} = ?)`;
