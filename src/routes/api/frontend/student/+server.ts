import { frontendPage } from '$server/frontend-page.ts';
import { load } from '$server/page-data/student.ts';
import type { RequestHandler } from '$server/runtime-responses.ts';

/** The Next.js frontend receives the same session-scoped data as the original page. */
export const GET: RequestHandler = (event) => frontendPage(setHeaders => load({ ...event, setHeaders }));
