import { confirmationPageData } from '$server/page-data/confirm-booking.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ url, setHeaders }) => {
  setHeaders({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' });
  return confirmationPageData(url.searchParams.get('t') ?? '');
};
