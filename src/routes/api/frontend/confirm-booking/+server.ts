import { json } from '@sveltejs/kit';
import { confirmationPageData } from '$server/page-data/confirm-booking.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ url }) =>
  json(confirmationPageData(url.searchParams.get('t') ?? ''), {
    headers: { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' },
  });
