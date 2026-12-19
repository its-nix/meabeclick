import {json, type RequestHandler} from '$server/runtime-responses.ts';
import {apiAuthDenied, ownerDenied} from '$server/auth.ts';
import {readJson} from '$server/http.ts';
import {approveQuiz, quizReviewForOwner, revokeQuiz} from '$server/quiz/approvals.ts';

const headers = {'Cache-Control':'private, no-store'};
type ApprovalHandler = RequestHandler<{treeId: string; version: string}>;

function approvalError(error: unknown): Response {
  const kind = error instanceof Error ? error.message : '';
  if (kind === 'quiz-version-unavailable') return json({error:kind}, {status:404, headers});
  if (kind === 'not-allowed') return json({error:'forbidden'}, {status:403, headers});
  if (kind === 'quiz-version-revoked' || kind === 'quiz-hash-mismatch') return json({error:kind}, {status:409, headers});
  console.error('[quiz] approval request failed');
  return json({error:'quiz-approval-failed'}, {status:500, headers});
}

/** Every tutor can read a version; `canDecide` says who may approve or revoke it. */
export const GET: ApprovalHandler = event => {
  const denied = apiAuthDenied(event);
  if (denied) return denied;
  try {
    const review = quizReviewForOwner(event.params.treeId, Number(event.params.version));
    return json({...review, canDecide: event.locals.tutor!.role === 'owner'}, {status:review.content || review.approval ? 200 : 404, headers});
  } catch (error) {
    return approvalError(error);
  }
};

export const POST: ApprovalHandler = async event => {
  const denied = ownerDenied(event);
  if (denied) return denied;
  if (event.request.headers.get('origin') !== event.url.origin) return json({error:'origin'}, {status:403, headers});
  const body = await readJson(event.request) as {action?: unknown; hash?: unknown} | null;
  if (!body || (body.action !== 'approve' && body.action !== 'revoke') ||
      typeof body.hash !== 'string' || !/^[0-9a-f]{64}$/.test(body.hash)) {
    return json({error:'invalid-approval'}, {status:400, headers});
  }
  const apply = body.action === 'approve' ? approveQuiz : revokeQuiz;
  try {
    const approval = apply(event.params.treeId, Number(event.params.version), body.hash, event.locals.tutor!.teacherId);
    return json({approval}, {headers});
  } catch (error) {
    return approvalError(error);
  }
};
