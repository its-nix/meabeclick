import { AsyncLocalStorage } from 'node:async_hooks';
import type { RuntimeCookies, RuntimeEvent } from './runtime-http.ts';

/* The request types every API route and server helper uses. They describe
   the event the API runtime builds (createRuntimeEvent in runtime-http.ts). */
export type Cookies = RuntimeCookies;
export type RequestEvent<Params extends Record<string, string> = Record<string, string>> = RuntimeEvent<App.Locals, Params>;
export type RequestHandler<Params extends Record<string, string> = Record<string, string>> =
  (event: RequestEvent<Params>) => Response | Promise<Response>;

export const requestOrigin = new AsyncLocalStorage<string>();

// Plain fields, not constructor parameter properties: unit tests load this
// file with Node's type stripping, which cannot run parameter properties.
class HttpError {
  readonly status: number;
  readonly body: { status: number; message: string };
  constructor(status: number, body: { status: number; message: string }) {
    this.status = status;
    this.body = body;
  }
}

class Redirect {
  readonly status: number;
  readonly location: string;
  constructor(status: number, location: string) {
    this.status = status;
    this.location = location;
  }
}

export function error(status: number, message = `Error: ${status}`): never {
  throw new HttpError(status, { status, message });
}

export function isHttpError(value: unknown): value is HttpError {
  return value instanceof HttpError;
}

export function redirect(status: number, location: string | URL, options?: { external?: true | string[] }): never {
  const href = String(location);
  const origin = requestOrigin.getStore();
  const url = new URL(href, origin);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      (url.origin !== origin && options?.external !== true && !options?.external?.includes(url.origin))) {
    throw new Error('Invalid redirect destination');
  }
  throw new Redirect(status, href);
}

export function isRedirect(value: unknown): value is Redirect {
  return value instanceof Redirect;
}

export const json = Response.json.bind(Response);

export function fail<T>(status: number, data: T) {
  return { status, data };
}
