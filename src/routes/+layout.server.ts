import type { LayoutServerLoad } from './$types';
import { analyticsWebsiteId } from '$lib/product-analytics.ts';

export const load: LayoutServerLoad = ({ locals }) => ({
  analyticsWebsiteId: analyticsWebsiteId(process.env.PRODUCT_ANALYTICS_WEBSITE_ID, locals.family?.kind),
});
