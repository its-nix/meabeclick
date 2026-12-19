import { frontendPage } from '$server/frontend-page.ts';
import { load } from '$server/page-data/tutor-setup.ts';
import type { RequestHandler } from '$server/runtime-responses.ts';

export const GET: RequestHandler<{ code: string }> = event =>
  frontendPage(() => load(event));
