import { frontendPage } from '$server/frontend-page.ts';
import { load } from '../../../../app/library/connection/+page.server';
import type { DriveConnectionData } from '$lib/frontend-tutor-contract.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = event =>
  frontendPage<DriveConnectionData>(setHeaders => load({
    ...event, url: new URL('/app/library/connection' + event.url.search, event.url), setHeaders,
  }));
