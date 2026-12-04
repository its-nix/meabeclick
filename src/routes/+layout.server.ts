import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ locals }) => {
  const id = process.env.PRODUCT_ANALYTICS_WEBSITE_ID;
  return {
    analyticsWebsiteId: locals.family?.kind !== 'student' && id && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id) ? id : undefined,
  };
};
