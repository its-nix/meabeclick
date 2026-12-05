import { PERMISSIONS_POLICY } from './lib/server/document-policy.ts';
import { createRuntimeEvent, rejectCrossSiteForm, type RuntimeEvent } from './lib/server/runtime-http.ts';
import { isHttpError, isRedirect, json, requestOrigin } from './lib/server/runtime-responses.ts';
import { startServer } from './lib/server/startup.ts';
import { observeRequest } from './lib/server/telemetry.ts';

type Handler = (event: RuntimeEvent<App.Locals, Record<string, string>>) => Response | Promise<Response>;
type Endpoints = Record<string, Handler | undefined>;
const bodyLimit = 512 * 1024;

const routes = Object.entries(import.meta.glob<Endpoints>('./routes/**/+server.ts')).map(([file, load]) => {
  const parts = file.slice('./routes/'.length, -'/+server.ts'.length).split('/');
  return { parts, load };
}).sort((a, b) => a.parts.filter(isParameter).length - b.parts.filter(isParameter).length);

function isParameter(part: string) {
  return part.startsWith('[') && part.endsWith(']');
}

function findRoute(path: string) {
  const parts = path.slice(1).split('/').map(decodeURIComponent);
  for (const route of routes) {
    if (route.parts.length !== parts.length) continue;
    const params: Record<string, string> = Object.create(null);
    const match = route.parts.every((part, index) => {
      if (!isParameter(part)) return part === parts[index];
      params[part.slice(1, -1)] = parts[index];
      return true;
    });
    if (match) return { params, load: route.load, pattern: '/' + route.parts.join('/') };
  }
}

export function startApiRuntime() {
  return startServer({ dev: process.env.NODE_ENV !== 'production' });
}

async function checkedRequest(request: Request): Promise<Request | Response> {
  const length = request.headers.get('content-length');
  if (Number(length) > bodyLimit) return new Response('Request body too large', { status: 413 });
  if (!request.body || length !== null) return request;

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > bodyLimit) {
        void reader.cancel().catch(() => {});
        return new Response('Request body too large', { status: 413 });
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return new Request(request.url, {
    method: request.method,
    headers: request.headers,
    signal: request.signal,
    body: bytes ? Buffer.concat(chunks, bytes) : undefined,
  });
}

export async function handleApiRequest(request: Request, address: string, origin: string) {
  const auth = await startApiRuntime();
  const path = new URL(request.url).pathname;
  let match: ReturnType<typeof findRoute>;
  try {
    match = findRoute(path);
  } catch (failure) {
    if (failure instanceof URIError) return json({ message: 'Malformed URL' }, { status: 400 });
    throw failure;
  }
  if (!match) return observeRequest(null, request, async () => json({ message: 'Not Found' }, { status: 404 }));
  const route = match;
  return observeRequest(route.pattern, request, () => handleMatchedRequest(request, address, origin, auth, route));
}

async function handleMatchedRequest(
  request: Request,
  address: string,
  origin: string,
  auth: Awaited<ReturnType<typeof startApiRuntime>>,
  match: NonNullable<ReturnType<typeof findRoute>>,
) {
  const bounded = await checkedRequest(request);
  if (bounded instanceof Response) return bounded;
  const { event, applyResponse } = createRuntimeEvent({
    request: bounded, address, origin, params: match.params,
    readLocals(cookies): App.Locals {
      const tutor = auth.validToken(cookies.get(auth.COOKIE_NAME) ?? null);
      return { tutor, authenticated: tutor !== null, family: auth.readFamilySession(cookies) };
    },
  });

  const rejected = rejectCrossSiteForm(event.request);
  if (rejected) return rejected;
  const endpoints = await match.load();
  const method = request.method;
  const handler = endpoints[method] ?? (method === 'HEAD' ? endpoints.GET : undefined);
  let response: Response;
  if (!handler) {
    const methods = Object.keys(endpoints).filter(key => /^[A-Z]+$/.test(key));
    if (methods.includes('GET') && !methods.includes('HEAD')) methods.push('HEAD');
    response = new Response(`${method} method not allowed`, { status: 405, headers: { Allow: methods.join(', ') } });
  } else {
    try {
      response = await requestOrigin.run(event.url.origin, () => handler(event));
    } catch (failure) {
      if (isRedirect(failure)) {
        response = new Response(null, { status: failure.status, headers: { Location: failure.location } });
      } else if (isHttpError(failure)) {
        response = json(failure.body, { status: failure.status });
      } else {
        console.error('API request failed', method, match.pattern, failure);
        response = json({ message: 'Internal Error' }, { status: 500 });
      }
    }
  }
  const result = applyResponse(response);
  result.headers.set('Permissions-Policy', PERMISSIONS_POLICY);
  return method === 'HEAD' ? new Response(null, result) : result;
}
