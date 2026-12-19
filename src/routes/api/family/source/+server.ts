/** "איך שמעתם עלינו?" on the confirmation screen of a family's first booking.
 *  The booking that created the account has just signed this browser in. */
import { json } from '$server/runtime-responses.ts';
import { answerFamilyAcquisitionSource, sanitizeHeardDetail, sanitizeHeardFrom } from '$server/acquisition-source.ts';
import type { RequestHandler } from '$server/runtime-responses.ts';

export const POST: RequestHandler = async ({ locals, request }) => {
  if (locals.family?.kind !== 'account') return json({ error: 'אין גישה' }, { status: 401 });
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return json({ error: 'אין גישה' }, { status: 403 });
  const body = await request.json().catch(() => null);
  const heardFrom = sanitizeHeardFrom(body?.heardFrom);
  if (!heardFrom) return json({ error: 'בחרו תשובה מהרשימה' }, { status: 400 });
  const saved = answerFamilyAcquisitionSource(locals.family.id, heardFrom, sanitizeHeardDetail(body.heardDetail, heardFrom));
  return saved ? json({ ok: true }) : json({ error: 'כבר רשמנו תשובה' }, { status: 409 });
};
