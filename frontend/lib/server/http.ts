// Shared HTTP answers for the route handlers: web-standard Response, never cached.

export function respond(status: number, headers: Record<string, string> = {}, cookies: string[] = []): Response {
  const h = new Headers({ 'Cache-Control': 'no-store', ...headers });
  for (const c of cookies) h.append('Set-Cookie', c);
  return new Response(null, { status, headers: h });
}

/** A 303 to a path on the site, so the browser follows with a GET. */
export function seeOther(site: URL, path: string, cookies: string[] = []): Response {
  return respond(303, { Location: new URL(path, site).toString() }, cookies);
}

/**
 * Refuses anything but a same-site POST. A browser always sends Origin on a form POST;
 * without one, Sec-Fetch-Site (when present) must say same-origin.
 */
export function postGuard(req: Request, siteOrigin: string): Response | null {
  if (req.method !== 'POST') return respond(405, { Allow: 'POST' });
  const origin = req.headers.get('origin');
  if (origin !== null) return origin === siteOrigin ? null : respond(403);
  const fetchSite = req.headers.get('sec-fetch-site');
  return fetchSite === null || fetchSite === 'same-origin' ? null : respond(403);
}
