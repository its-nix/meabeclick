import { frontendPage } from '$server/frontend-page.ts';
import type { ReportPageData } from '$lib/report-frontend.ts';
import { load } from '$server/page-data/report.ts';
import type { RequestHandler } from '$server/runtime-responses.ts';

export const GET: RequestHandler = event => frontendPage<ReportPageData>(setHeaders =>
  load({ ...event, url: new URL(`/app/report/${encodeURIComponent(event.params.booking)}${event.url.search}`, event.url), setHeaders }));
