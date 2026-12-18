import { bookingPageData } from '$server/page-data/booking.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals, setHeaders }) => {
  setHeaders({ 'Cache-Control': 'private, no-store' });
  return bookingPageData(locals);
};
