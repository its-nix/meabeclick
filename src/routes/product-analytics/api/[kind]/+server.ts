import { analyticsPreferenceCookie, sanitizedPayload, validErrorOccurrence } from '$lib/product-analytics';
import type { RequestHandler } from './$types';

const maxBody = 512_000;
const limit = { minute: -1, requests: 0, replayBytes: 0, clients: new Map<string, number>() };

function acceptRequest(client: string) {
  const minute = Math.floor(Date.now() / 60_000);
  if (limit.minute !== minute) {
    limit.minute = minute;
    limit.requests = 0;
    limit.replayBytes = 0;
    limit.clients.clear();
  }
  const requests = limit.clients.get(client) ?? 0;
  if (requests >= 90 || limit.requests >= 600) return false;
  limit.clients.set(client, requests + 1);
  limit.requests++;
  return true;
}

export const POST: RequestHandler = async ({ request, url, params, cookies, locals, getClientAddress }) => {
  const site = process.env.PRODUCT_ANALYTICS_WEBSITE_ID;
  const choice = cookies.get(analyticsPreferenceCookie);
  const { kind } = params;
  if (!site || (choice !== 'events' && choice !== 'replay') || locals.family?.kind === 'student' ||
      request.headers.get('sec-fetch-site') !== 'same-origin' || (request.headers.get('sec-gpc') === '1' || request.headers.get('dnt') === '1') ||
      (kind !== 'send' && kind !== 'record')) return new Response(null, { status: 404 });
  if (Number(request.headers.get('content-length')) > maxBody) return new Response(null, { status: 413 });

  const client = getClientAddress();
  if (!acceptRequest(client)) return new Response(null, { status: 429, headers: { 'Retry-After': '60' } });
  try {
    const text = await request.text();
    const bytes = Buffer.byteLength(text);
    if (bytes > maxBody) return new Response(null, { status: 413 });
    const { type, payload } = JSON.parse(text);
    if (payload?.website !== site) return new Response(null, { status: 400 });

    let clean: object;
    if (kind === 'send') {
      const event = sanitizedPayload(payload.url, type, payload, url.hostname);
      if (!event || (type === 'error' && !validErrorOccurrence(payload.eventId))) {
        return new Response(null, { status: 400 });
      }
      clean = type === 'error' ? { ...event, version: 1, eventId: payload.eventId, timestamp: Date.now() } : event;
    } else {
      const referrer = request.headers.get('referer');
      if (choice !== 'replay' || referrer !== `${url.origin}/`) return new Response(null, { status: 204 });
      if (!Array.isArray(payload.events) || !payload.events.length || payload.events.length > 200 ||
          (type !== 'record' && type !== 'heatmap')) return new Response(null, { status: 400 });
      if (type === 'heatmap' && payload.events.some((event: { url?: string }) =>
        !event || (event.url !== '/' && event.url !== `${url.origin}/`))) {
        return new Response(null, { status: 400 });
      }
      if (limit.replayBytes + bytes > 16_000_000) return new Response(null, { status: 429, headers: { 'Retry-After': '60' } });
      limit.replayBytes += bytes;
      clean = { website: site, events: payload.events, timestamp: payload.timestamp };
    }

    const headers = new Headers({
      'content-type': 'application/json',
      'user-agent': request.headers.get('user-agent') ?? '',
      'x-real-ip': client,
    });
    const cache = request.headers.get('x-umami-cache');
    if (cache) headers.set('x-umami-cache', cache);
    const endpoint = new URL(`/api/${kind}`, process.env.PRODUCT_ANALYTICS_INTERNAL_URL || 'http://meabeclick-analytics:3000');
    const response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ type, payload: clean }),
      signal: AbortSignal.timeout(2500),
    });
    return new Response(response.body, { status: response.status, headers: { 'content-type': 'application/json' } });
  } catch {
    return new Response(null, { status: 400 });
  }
};
