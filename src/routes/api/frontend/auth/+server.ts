import { error } from '$server/runtime-responses.ts';
import { frontendPage } from '$server/frontend-page.ts';
import { analyticsWebsiteId } from '$lib/product-analytics.ts';
import { load as enter } from '$server/page-data/enter.ts';
import { load as login } from '$server/page-data/login.ts';
import { load as onboarding } from '$server/page-data/onboarding.ts';
import { load as portal } from '$server/page-data/portal.ts';
import type { RequestHandler } from '$server/runtime-responses.ts';

export const GET: RequestHandler = (event) => {
  const view = event.url.searchParams.get('view');
  if (view === 'analytics') return frontendPage(() => ({
    websiteId: analyticsWebsiteId(process.env.PRODUCT_ANALYTICS_WEBSITE_ID, event.locals.family?.kind) ?? null,
  }));
  if (view === 'enter') return frontendPage(setHeaders => enter({ ...event, setHeaders }));
  if (view === 'login') return frontendPage(() => login(event));
  if (view === 'onboarding') return frontendPage(setHeaders => onboarding({ ...event, setHeaders }));
  if (view === 'portal') return frontendPage(() => portal(event));
  error(404);
};
