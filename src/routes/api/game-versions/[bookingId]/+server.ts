import { json } from '$server/runtime-responses.ts';
import { apiAuthDenied } from '$server/auth.ts';
import { readJson } from '$server/http.ts';
import { deliverLesson, lessonDelivery, studentDeliveryEnabled } from '$server/native-learning/delivery.ts';
import { nativeApprovalContext, runNativeGameApprovals } from '$server/native-learning/approval-google.ts';
import { approveGameEdit } from '$server/native-learning/game-library.ts';
import type { RequestHandler } from '$server/runtime-responses.ts';

const headers = { 'Cache-Control': 'private, no-store' };
const STATUS: Record<string, number> = { game_not_found: 404, game_version_changed: 409, game_version_invalid: 409, drive_unavailable: 503 };

/** Approve the edit a tutor saw in one lesson's game file, then bring it to the student if the lesson itself is approved. */
export const POST: RequestHandler = async event => {
  const denied = apiAuthDenied(event);
  if (denied) return denied;
  if (event.request.headers.get('origin') !== event.url.origin) return json({ error: 'origin' }, { status: 403, headers });
  const bookingId = Number(event.params.bookingId);
  const body = await readJson(event.request) as { fileId?: unknown; sha256?: unknown } | null;
  if (!body || typeof body.fileId !== 'string' || typeof body.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(body.sha256)) {
    return json({ error: 'invalid-approval' }, { status: 400, headers });
  }
  try {
    const google = await nativeApprovalContext().catch(() => null);
    if (!google) throw Error('drive_unavailable');
    await approveGameEdit(event.locals.tutor!, { bookingId, fileId: body.fileId, sha256: body.sha256 }, google.api);
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (STATUS[code]) return json({ error: code }, { status: STATUS[code], headers });
    console.error('[games] approval request failed');
    return json({ error: 'game-approval-failed' }, { status: 500, headers });
  }
  // The approval is saved. A copy that fails now is done by the timer's next pass.
  const delivery = lessonDelivery(bookingId);
  if (delivery && ['pending', 'failed'].includes(delivery.status) && studentDeliveryEnabled()) await deliverLesson(bookingId);
  else await runNativeGameApprovals({ wait: true }).catch(() => null);
  return json({ ok: true }, { headers });
};
