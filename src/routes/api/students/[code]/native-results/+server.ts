import { json } from '$server/runtime-responses.ts';
import { scopedStudent, teacherFilter } from '$server/tutor-scope.ts';
import { apiAuthDenied } from '$server/auth.ts';
import { decideTutorReview, tutorNativeResults, TutorResultError } from '$server/native-learning/tutor-results.ts';
import type { RequestHandler } from '$server/runtime-responses.ts';

const headers = { 'Cache-Control': 'private, no-store' };

export const GET: RequestHandler = event => {
  const denied = apiAuthDenied(event); if (denied) return denied;
  const student = scopedStudent(event.locals.tutor!, event.params.code);
  if (!student) return json({ error: 'התלמיד/ה לא נמצא/ה' }, { status: 404, headers });
  return json({ games: tutorNativeResults(student.id, teacherFilter(event.locals.tutor!)) }, { headers });
};

export const POST: RequestHandler = async event => {
  const denied = apiAuthDenied(event); if (denied) return denied;
  const student = scopedStudent(event.locals.tutor!, event.params.code);
  if (!student) return json({ error: 'התלמיד/ה לא נמצא/ה' }, { status: 404, headers });
  let body: { resultId?: unknown; outcome?: unknown };
  try { body = await event.request.json(); } catch { return json({ error: 'בקשה לא תקינה' }, { status: 400, headers }); }
  if (!body || typeof body !== 'object') return json({ error: 'בקשה לא תקינה' }, { status: 400, headers });
  if (scopedStudent(event.locals.tutor!, event.params.code)?.id !== student.id) {
    return json({ error: 'התלמיד/ה לא נמצא/ה' }, { status: 404, headers });
  }
  const teacherId = teacherFilter(event.locals.tutor!);
  try { decideTutorReview(student.id, body.resultId, body.outcome, teacherId); return json({ games: tutorNativeResults(student.id, teacherId) }, { headers }); }
  catch (e) { return e instanceof TutorResultError ? json({ error: e.message }, { status: e.status, headers }) : json({ error: 'לא הצלחנו לשמור את ההכרעה. אפשר לנסות שוב.' }, { status: 500, headers }); }
};
