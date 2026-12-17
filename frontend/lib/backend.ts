import { headers } from "next/headers";
import { forbidden, notFound, redirect } from "next/navigation";
import { apiAddress, apiOrigin, getApiRuntime } from "@/lib/api-runtime";
import { isSafeBackendPath } from "@/lib/backend-path";

export function localDestination(location: string | null): string | null {
  if (!location?.startsWith("/") || location.startsWith("//") || /[\\\u0000-\u0020]/.test(location)) {
    return null;
  }
  return location;
}

export async function backendFetch(path: string, options: RequestInit = {}): Promise<Response> {
  if (!isSafeBackendPath(path)) throw new Error("Invalid backend path");
  const upstream = new URL(process.env.MEABECLICK_BACKEND_URL ?? "http://127.0.0.1:3000");
  const requestHeaders = new Headers(options.headers);
  requestHeaders.set("accept", "application/json");
  const incoming = await headers();
  const cookie = incoming.get("cookie");
  if (cookie) requestHeaders.set("cookie", cookie);
  const api = getApiRuntime();
  // The backend limits requests per client address and reads it from this
  // header. Caddy sets it on the way in; pass it on, or every server-side
  // page load looks like it comes from the frontend container itself.
  const header = process.env.ADDRESS_HEADER || "x-forwarded-for";
  const forwarded = incoming.get(header);
  if (forwarded) requestHeaders.set(header, forwarded);
  if (api) {
    const request = new Request(new URL(path, upstream), { ...options, headers: requestHeaders });
    const signal = options.signal;
    signal?.throwIfAborted();
    const response = api.handleApiRequest(request, apiAddress(request), apiOrigin(request));
    if (!signal) return response;
    let onAbort: () => void = () => {};
    const cancelled = new Promise<never>((_, reject) => {
      onAbort = () => reject(signal.reason);
      signal.addEventListener("abort", onAbort, { once: true });
    });
    try {
      return await Promise.race([response, cancelled]);
    } finally {
      signal.removeEventListener("abort", onAbort);
    }
  }
  return fetch(new URL(path, upstream), { ...options, headers: requestHeaders, cache: "no-store", redirect: "manual" });
}

export async function backendPage<T>(path: string): Promise<T> {
  const response = await backendFetch(path);
  if ([301, 302, 303, 307, 308].includes(response.status)) {
    const location = localDestination(response.headers.get("location"));
    if (location) redirect(location);
  }
  if (response.status === 403) forbidden();
  if (response.status === 404) notFound();
  if (!response.ok) throw new Error(`Page data unavailable (${response.status})`);
  return response.json() as Promise<T>;
}
