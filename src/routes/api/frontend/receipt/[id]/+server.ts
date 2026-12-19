import { frontendPage } from '$server/frontend-page.ts';
import { load } from '$server/page-data/receipt.ts';
import type { RequestHandler } from '$server/runtime-responses.ts';

export const GET: RequestHandler<{ id: string }> = event =>
  frontendPage(setHeaders => load({ ...event, setHeaders }));
