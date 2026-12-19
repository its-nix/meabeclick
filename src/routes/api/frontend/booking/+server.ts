import { json } from '$server/runtime-responses.ts';
import { bookingPageData } from '$server/page-data/booking.ts';
import type { RequestHandler } from '$server/runtime-responses.ts';

export const GET: RequestHandler = ({ locals }) =>
  json(bookingPageData(locals), { headers: { 'Cache-Control': 'private, no-store' } });
