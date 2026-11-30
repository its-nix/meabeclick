/** Call after the dashboard session guard. Legacy dashboard logins are owner-only. */
export function reportTeacherFilter(locals: { authenticated: boolean; tutor?: { role: 'owner' | 'tutor'; teacherId: number } | null }): number | null {
  return locals.tutor && locals.tutor.role !== 'owner' ? locals.tutor.teacherId : null;
}

export { BOOKING_TEACHER_SCOPE } from '../booking-scope.ts';
