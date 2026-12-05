import { parseCookie, stringifySetCookie, type SerializeOptions } from 'cookie';

export interface RuntimeCookies {
  get(name: string): string | undefined;
  set(name: string, value: string, options?: SerializeOptions): void;
  delete(name: string, options?: SerializeOptions): void;
}

export interface RuntimeEvent<Locals, Params extends Record<string, string> = Record<string, string>> {
  request: Request;
  url: URL;
  params: Params;
  locals: Locals;
  cookies: RuntimeCookies;
  getClientAddress(): string;
  setHeaders(headers: Record<string, string>): void;
}

interface RuntimeEventOptions<Locals, Params extends Record<string, string>> {
  request: Request;
  params?: Params;
  // Both values come from the deployment or an ingress that authenticates the proxy.
  address: string;
  origin?: string;
  development?: boolean;
  readLocals(cookies: RuntimeCookies): Locals;
}

type PendingCookie = Omit<SerializeOptions, 'path'> & { name: string; value: string; path: string };

function matchesCookie(url: URL, cookie: PendingCookie): boolean {
  const domain = cookie.domain?.replace(/^\./, '');
  const path = cookie.path.replace(/\/$/, '');
  return (!domain || url.hostname === domain || url.hostname.endsWith(`.${domain}`))
    && (url.pathname === path || url.pathname.startsWith(`${path}/`));
}

function publicRequest(request: Request, origin?: string): Request {
  if (!origin) return request;
  const original = new URL(request.url);
  const url = new URL(origin);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new TypeError('Expected a trusted HTTP origin with no path, credentials, query or fragment.');
  }
  if (url.origin === original.origin) return request;
  url.pathname = original.pathname;
  url.search = original.search;
  // A Request also supplies RequestInit, including the original body stream, signal and headers.
  return new Request(url, request);
}

export function createRuntimeEvent<Locals, Params extends Record<string, string> = Record<string, string>>({
  request: incoming,
  params = {} as Params,
  address,
  origin,
  development = process.env.NODE_ENV === 'development',
  readLocals,
}: RuntimeEventOptions<Locals, Params>): { event: RuntimeEvent<Locals, Params>; applyResponse(response: Response): Response } {
  const request = publicRequest(incoming, origin);
  const url = new URL(request.url);
  const incomingCookies = parseCookie(request.headers.get('cookie') ?? '');
  const pendingCookies = new Map<string, PendingCookie>();
  const pendingHeaders = new Headers();

  const cookies: RuntimeCookies = {
    get(name) {
      let best: PendingCookie | undefined;
      for (const cookie of pendingCookies.values()) {
        if (cookie.name === name && matchesCookie(url, cookie) && (!best || cookie.path.length > best.path.length)) {
          best = cookie;
        }
      }
      if (!best) return incomingCookies[name];
      return best.maxAge === 0 ? undefined : best.value;
    },
    set(name, value, options = {}) {
      const path = options.path ?? '/';
      const cookie: PendingCookie = {
        httpOnly: true,
        secure: !development && !(url.hostname === 'localhost' && url.protocol === 'http:'),
        sameSite: 'lax',
        ...options,
        name,
        value,
        path: !options.domain || options.domain === url.hostname ? new URL(path, url).pathname : path,
      };
      pendingCookies.set(JSON.stringify([cookie.domain, cookie.path, name]), cookie);
    },
    delete(name, options) {
      cookies.set(name, '', { ...options, maxAge: 0 });
    },
  };

  const event: RuntimeEvent<Locals, Params> = {
    request,
    url,
    params,
    locals: readLocals(cookies),
    cookies,
    getClientAddress: () => address,
    setHeaders(headers) {
      for (const [name, value] of Object.entries(headers)) {
        const key = name.toLowerCase();
        if (key === 'set-cookie') throw new TypeError('Use cookies.set() to set a cookie.');
        if (key !== 'server-timing' && pendingHeaders.has(key)) throw new TypeError(`Header ${name} was already set.`);
        pendingHeaders.append(key, value);
      }
    },
  };

  return {
    event,
    applyResponse(response) {
      const headers = new Headers(response.headers);
      pendingHeaders.forEach((value, name) => headers.set(name, value));
      for (const { encode, ...cookie } of pendingCookies.values()) {
        headers.append('set-cookie', stringifySetCookie(cookie, { encode }));
      }
      // Rebuild only the headers so immutable redirect and upstream responses also work.
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    },
  };
}

const FORM_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const FORM_CONTENT_TYPES = new Set(['application/x-www-form-urlencoded', 'multipart/form-data', 'text/plain', 'text/ping']);

/** Reject cross-site mutations that browsers can send without a CORS preflight. */
export function rejectCrossSiteForm(request: Request): Response | null {
  if (!FORM_METHODS.has(request.method)) return null;
  const contentType = request.headers.get('content-type');
  if (contentType && !FORM_CONTENT_TYPES.has(contentType.split(';', 1)[0].trim().toLowerCase())) return null;
  if (request.headers.get('origin') === new URL(request.url).origin) return null;

  const message = `Cross-site ${request.method} form submissions are forbidden`;
  return request.headers.get('accept') === 'application/json'
    ? Response.json({ message }, { status: 403 })
    : new Response(message, { status: 403 });
}
