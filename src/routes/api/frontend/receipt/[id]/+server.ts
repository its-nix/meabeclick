import { frontendPage } from '$server/frontend-page.ts';
import { load } from '$server/page-data/receipt.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = event =>
  frontendPage(setHeaders => load({ ...event, setHeaders }));
