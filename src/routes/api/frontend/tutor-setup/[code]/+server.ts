import { frontendPage } from '$server/frontend-page.ts';
import { load } from '../../../../app/tutor-setup/[code]/+page.server';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = event =>
  frontendPage(() => load(event));
