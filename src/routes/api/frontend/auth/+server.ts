import { error } from '@sveltejs/kit';
import { frontendPage } from '$server/frontend-page.ts';
import { load as enter } from '../../../enter/+page.server';
import { load as login } from '../../../login/+page.server';
import { load as onboarding } from '../../../onboarding/+page.server';
import { load as portal } from '../../../portal/+page.server';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) => {
  const view = event.url.searchParams.get('view');
  if (view === 'enter') return frontendPage(setHeaders => enter({ ...event, setHeaders }));
  if (view === 'login') return frontendPage(() => login(event));
  if (view === 'onboarding') return frontendPage(setHeaders => onboarding({ ...event, setHeaders }));
  if (view === 'portal') return frontendPage(() => portal(event));
  error(404);
};
