import { frontendPage } from '$server/frontend-page.ts';
import { load } from '$server/page-data/plan.ts';
import type { RequestHandler } from '$server/runtime-responses.ts';

export const GET: RequestHandler<{ code: string }> = event => frontendPage(setHeaders => {
  const url = new URL(event.url);
  url.pathname = `/app/plan/${encodeURIComponent(event.params.code)}`;
  return load({ ...event, url, setHeaders });
});
