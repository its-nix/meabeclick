import { requireOwner } from '$server/auth.ts';
import type { PageServerLoad } from './$types';

/** Approved Option C shell: deliberately no DB, aggregate or service imports. */
export const load: PageServerLoad = (event) => {
  requireOwner(event);
  event.setHeaders({ 'cache-control': 'private, no-store' });
  return {};
};
