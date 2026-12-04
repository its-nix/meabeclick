import { frontendPage } from '$server/frontend-page.ts';
import { load } from '../../../../app/receipt/[id]/+page.server';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = event =>
  frontendPage(setHeaders => load({ ...event, setHeaders }));
