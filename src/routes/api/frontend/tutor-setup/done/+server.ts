import { frontendPage } from '$server/frontend-page.ts';
import { load } from '$server/page-data/tutor-setup-done.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = event =>
  frontendPage(() => load(event));
