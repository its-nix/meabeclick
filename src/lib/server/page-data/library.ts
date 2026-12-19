/**
 * The teaching workspace: the tutor's Google Drive library of lessons. Tutor only.
 */
import { requireAuth } from '$server/auth.ts';
import {nativeWorkspace} from '$server/learning-archive.ts';
import type { RequestEvent } from '$server/runtime-responses.ts';

export const load = (event: RequestEvent) => {
  const { role } = requireAuth(event);
  event.setHeaders({ 'Cache-Control': 'private, no-store' });
  return { isOwner: role === 'owner', nativeWorkspace:nativeWorkspace() };
};
