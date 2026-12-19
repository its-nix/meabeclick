import { isHttpError, isRedirect, json } from './runtime-responses.ts';

export async function frontendPage<T>(load: (setHeaders: (headers: Record<string, string>) => void) => T | Promise<T>) {
  const headers = new Headers();
  try {
    const data = await load((values) => {
      for (const [name, value] of Object.entries(values)) headers.set(name, value);
    });
    headers.set('Cache-Control', 'private, no-store');
    return json(data, { headers });
  } catch (error) {
    headers.set('Cache-Control', 'private, no-store');
    if (isRedirect(error)) {
      headers.set('Location', error.location);
      return new Response(null, { status: error.status, headers });
    }
    if (isHttpError(error)) return json(error.body, { status: error.status, headers });
    throw error;
  }
}
