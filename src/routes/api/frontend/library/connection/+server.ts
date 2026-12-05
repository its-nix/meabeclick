import { isHttpError, isRedirect, json } from '@sveltejs/kit';
import { frontendPage } from '$server/frontend-page.ts';
import { load, _connectionActions } from '../../../../app/library/connection/+page.server';
import type { DriveConnectionActionResult, DriveConnectionData } from '$lib/frontend-tutor-contract.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = event =>
  frontendPage<DriveConnectionData>(setHeaders => load({
    ...event, url: new URL('/app/library/connection' + event.url.search, event.url), setHeaders,
  }));

export const POST: RequestHandler = async event => {
  const action = event.url.searchParams.get('action');
  const respond = (result: DriveConnectionActionResult, status = 200) =>
    json(result, { status, headers: { 'Cache-Control': 'private, no-store' } });

  if (action !== 'connect' && action !== 'verify') return respond({ message: 'invalid action' }, 400);
  try {
    const failure = await _connectionActions[action](event);
    return respond(failure.data, failure.status);
  } catch (error) {
    if (isRedirect(error)) return respond({ destination: error.location });
    if (isHttpError(error)) return respond(error.body, error.status);
    throw error;
  }
};
