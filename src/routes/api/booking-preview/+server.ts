import { json } from '@sveltejs/kit';
import { isLessonMode } from '$lib/lesson-mode.ts';
import { previewAssignment } from '$server/booking-schedule.ts';
import { resolveFamilyAccess } from '$server/family.ts';
import { readJson } from '$server/http.ts';
import type { RequestHandler } from './$types';

const headers = { 'Cache-Control': 'private, no-store' };

export const POST: RequestHandler = async ({ locals, request }) => {
  const parsed = await readJson(request);
  if (parsed instanceof Response) return parsed;
  const { start, durationMin, mode, studentCode, publicOnly, weeks = 1 } = (parsed ?? {}) as Record<string, unknown>;
  if (typeof start !== 'string' || typeof durationMin !== 'number' || typeof weeks !== 'number' || !Number.isInteger(weeks) || weeks < 1 || weeks > 12) {
    return json({ error: 'המועד שנבחר לא תקין' }, { status: 400, headers });
  }

  // An anonymous request only sees the public roster, even if it submits
  // an email or student code. Continuity requires an account session.
  const access = !publicOnly && locals.family?.kind === 'account' ? resolveFamilyAccess(locals.family) : null;
  const student = access?.students.find(s => s.code === studentCode);
  const assignment = await previewAssignment({
    studentId: student?.id ?? null, accountId: access?.account.id ?? null,
    start, durationMin, weeks, mode: isLessonMode(mode) ? mode : null,
  });
  return json({ assignment }, { headers });
};
