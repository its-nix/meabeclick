import { AsyncLocalStorage } from 'node:async_hooks';

export const requestOrigin = new AsyncLocalStorage<string>();

class HttpError {
  constructor(readonly status: number, readonly body: { status: number; message: string }) {}
}

class Redirect {
  constructor(readonly status: number, readonly location: string) {}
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
