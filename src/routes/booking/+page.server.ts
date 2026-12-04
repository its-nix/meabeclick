import { bookingPageData } from './booking-data.server.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals, setHeaders }) => {
  setHeaders({ 'Cache-Control': 'private, no-store' });
  return bookingPageData(locals);
};
