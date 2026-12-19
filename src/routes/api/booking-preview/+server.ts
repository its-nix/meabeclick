import { json } from '$server/runtime-responses.ts';
import { isLessonMode } from '$lib/lesson-mode.ts';
import { previewAssignment } from '$server/booking-schedule.ts';
import { resolveFamilyAccess } from '$server/family.ts';
import { readJson } from '$server/http.ts';
import type { RequestHandler } from '$server/runtime-responses.ts';

const headers = { 'Cache-Control': 'private, no-store' };

export const POST: RequestHandler = async ({ locals, request }) => {
  const parsed = await readJson(request);
  if (parsed instanceof Response) return parsed;
  const { start, durationMin, mode, studentCode, publicOnly, weeks } = (parsed ?? {}) as Record<string, unknown>;
  if (typeof start !== 'string' || typeof durationMin !== 'number' || (weeks !== undefined && weeks !== 1)) {
    return json({ error: 'לא הצלחנו לקרוא את המועד שבחרתם. בחרו שעה מחדש.' }, { status: 400, headers });
  }

  // An anonymous request only sees the public roster, even if it submits
  // an email or student code. Continuity requires an account session.
  const access = !publicOnly && locals.family?.kind === 'account' ? resolveFamilyAccess(locals.family) : null;
  const student = access?.students.find(s => s.code === studentCode);
  const assignment = await previewAssignment({
    studentId: student?.id ?? null, accountId: access?.account.id ?? null,
    start, durationMin, mode: isLessonMode(mode) ? mode : null,
  });
  return json({ assignment }, { headers });
};
