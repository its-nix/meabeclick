import { headers } from "next/headers";
import { forbidden, notFound, redirect } from "next/navigation";

export function localDestination(location: string | null): string | null {
  if (!location?.startsWith("/") || location.startsWith("//") || /[\\\u0000-\u0020]/.test(location)) {
    return null;
  }
  return location;
}

export async function backendFetch(path: string, options: RequestInit = {}): Promise<Response> {
  if (!localDestination(path)) throw new Error("Invalid backend path");
  const upstream = new URL(process.env.MEABECLICK_BACKEND_URL ?? "http://127.0.0.1:3000");
  const requestHeaders = new Headers(options.headers);
  requestHeaders.set("accept", "application/json");
  const cookie = (await headers()).get("cookie");
  if (cookie) requestHeaders.set("cookie", cookie);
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
