import { json } from '$server/runtime-responses.ts';
import { confirmationPageData } from '$server/page-data/confirm-booking.ts';
import type { RequestHandler } from '$server/runtime-responses.ts';

export const GET: RequestHandler = ({ url }) =>
  json(confirmationPageData(url.searchParams.get('t') ?? ''), {
    headers: { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' },
  });
