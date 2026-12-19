/**
 * Direct port of server/app.mjs's `POST /api/calendar-failures/:id/resolve`.
 */
import { json } from '$server/runtime-responses.ts';
import { ownerDenied } from '$server/auth.ts';
import { resolveCalendarFailure } from '$server/db.ts';
import type { RequestHandler } from '$server/runtime-responses.ts';

export const POST: RequestHandler = async (event) => {
  const denied = ownerDenied(event);
  if (denied) return denied;
  return json({ resolved: resolveCalendarFailure(Number(event.params.id)) });
};
