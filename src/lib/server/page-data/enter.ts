import { googleEnabled } from '$server/google-login.ts';
import type { RequestEvent } from '@sveltejs/kit';

export const load = ({ setHeaders }: Pick<RequestEvent, 'setHeaders'>) => {
  setHeaders({
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'same-origin',
  });
  return { googleEnabled: googleEnabled() };
};
