/**
 * Direct port of server/auth.mjs's `mountAuth` GET /api/me handler.
 * Unauthenticated and always 200 — the harness polls this to know the
 * server is up (see tests/characterization/harness.mjs).
 */
import { json } from '$server/runtime-responses.ts';
import type { RequestHandler } from '$server/runtime-responses.ts';

export const GET: RequestHandler = ({ locals }) => {
  const headers: Record<string, string> = {};
  if (locals.authenticated) {
    const release = [process.env.BUILD_SHA, process.env.STAGING_IMAGE].filter(Boolean).join(' ');
    if (release) headers['x-meabeclick-release'] = release;
  }
  return json({ authenticated: locals.authenticated }, { headers });
};
