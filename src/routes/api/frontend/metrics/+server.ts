import { frontendPage } from '$server/frontend-page.ts';
import { requireOwner } from '$server/auth.ts';
import type { RequestHandler } from '$server/runtime-responses.ts';

export const GET: RequestHandler = event =>
  frontendPage(() => {
    requireOwner({ ...event, url: new URL('/app/metrics', event.url) });
    return {};
  });
