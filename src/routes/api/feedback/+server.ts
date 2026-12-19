/**
 * POST /api/feedback — the public site-feedback form's write path. The logic
 * (and the order of its checks) lives in $server/feedback-handler.ts, because
 * a `+server.ts` cannot be imported by `node --test`.
 */
import { handleFeedbackPost } from '$server/feedback-handler.ts';
import type { RequestHandler } from '$server/runtime-responses.ts';

export const POST: RequestHandler = ({ request, getClientAddress }) =>
  handleFeedbackPost(request, getClientAddress);
