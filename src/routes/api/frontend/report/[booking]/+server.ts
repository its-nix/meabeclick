import { frontendPage } from '$server/frontend-page.ts';
import type { ReportPageData } from '$lib/report-frontend.ts';
import { load } from '../../../../app/report/[booking]/+page.server.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = event => frontendPage<ReportPageData>(setHeaders =>
  load({ ...event, url: new URL(`/app/report/${encodeURIComponent(event.params.booking)}${event.url.search}`, event.url), setHeaders }));
