import { frontendPage } from '$server/frontend-page.ts';
import { load } from '../../../app/student/games/+page.server.ts';
import type { RequestHandler } from './$types';

/** The Next.js frontend receives the same session-scoped data as the original page. */
export const GET: RequestHandler = (event) => frontendPage(setHeaders => load({ ...event, setHeaders }));
