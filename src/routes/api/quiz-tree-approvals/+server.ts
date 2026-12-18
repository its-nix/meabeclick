import {json} from '@sveltejs/kit';
import {apiAuthDenied} from '$server/auth.ts';
import {listQuizVersionsForOwner} from '$server/quiz/approvals.ts';
import type {RequestHandler} from './$types';

/** Every tutor can read the quizzes. Only the owner can approve or revoke one. */
export const GET: RequestHandler = event => {
  const denied = apiAuthDenied(event);
  if (denied) return denied;
  return json(listQuizVersionsForOwner(), {headers:{'Cache-Control':'private, no-store'}});
};
