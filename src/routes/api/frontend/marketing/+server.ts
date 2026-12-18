import { frontendPage } from '$server/frontend-page.ts';
import { load } from '$server/page-data/marketing.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = event =>
  frontendPage(setHeaders => load({ ...event, url: new URL('/app/marketing' + event.url.search, event.url), setHeaders }));
