import { json } from '@sveltejs/kit';
import { confirmationPageData } from '../../../confirm-booking/confirmation-data.server.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ url }) =>
  json(confirmationPageData(url.searchParams.get('t') ?? ''), {
    headers: { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' },
  });
