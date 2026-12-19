/**
 * Direct port of server/auth.mjs's `mountAuth` POST /api/logout handler:
 * clear the session cookie by expiring it immediately. Unlike the port's
 * source, it also ends the tutor's sessions on every other device: a stolen
 * cookie is dead the moment she signs out.
 */
import { json } from '$server/runtime-responses.ts';
import { COOKIE_NAME, revokeTutorSessions } from '$server/auth.ts';
import type { RequestHandler } from '$server/runtime-responses.ts';

export const POST: RequestHandler = ({ cookies, locals }) => {
  if (locals.tutor) revokeTutorSessions(locals.tutor.teacherId);
  cookies.delete(COOKIE_NAME, { path: '/' });
  return json({ ok: true });
};
