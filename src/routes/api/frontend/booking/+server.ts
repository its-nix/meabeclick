import { json } from '@sveltejs/kit';
import { bookingPageData } from '../../../booking/booking-data.server.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals }) =>
  json(bookingPageData(locals), { headers: { 'Cache-Control': 'private, no-store' } });
