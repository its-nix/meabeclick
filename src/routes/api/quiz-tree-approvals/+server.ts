import {json} from '@sveltejs/kit';
import {ownerDenied} from '$server/auth.ts';
import {listQuizVersionsForOwner} from '$server/quiz/approvals.ts';
import type {RequestHandler} from './$types';

export const GET: RequestHandler = event => {
  const denied = ownerDenied(event);
  if (denied) return denied;
  return json(listQuizVersionsForOwner(), {headers:{'Cache-Control':'private, no-store'}});
};
