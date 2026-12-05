import type { Handle } from '@sveltejs/kit/hooks';
import { dev } from '$app/env';
import { startServer } from '$server/startup.ts';
import { observeRequest } from '$server/telemetry.ts';

const { validToken, COOKIE_NAME, readFamilySession } = await startServer({ dev });
const { PERMISSIONS_POLICY } = await import('$server/document-policy.ts');

export const handle: Handle = ({ event, resolve }) => observeRequest(event.route.id, event.request, async () => {
  event.locals.tutor = validToken(event.cookies.get(COOKIE_NAME) ?? null);
  event.locals.authenticated = event.locals.tutor !== null;
  event.locals.family = readFamilySession(event.cookies);
  const response = await resolve(event);
  // Every response, pages and API alike. The Content-Security-Policy is
  // NOT set here: SvelteKit adds it per page with the hydration script's
  // nonce (vite.config.ts), and the two document endpoints set their own.
  response.headers.set('Permissions-Policy', PERMISSIONS_POLICY);
  return response;
});
