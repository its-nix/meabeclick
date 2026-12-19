import { frontendPage } from '$server/frontend-page.ts';
import { load } from '$server/page-data/tutor-setup-done.ts';
import type { RequestHandler } from '$server/runtime-responses.ts';

export const GET: RequestHandler = event =>
  frontendPage(() => load(event));
