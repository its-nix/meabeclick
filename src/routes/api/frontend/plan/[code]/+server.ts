import { frontendPage } from '$server/frontend-page.ts';
import { load } from '../../../../app/plan/[code]/+page.server.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = event => frontendPage(setHeaders => {
  const url = new URL(event.url);
  url.pathname = `/app/plan/${encodeURIComponent(event.params.code)}`;
  return load({ ...event, url, setHeaders });
});
