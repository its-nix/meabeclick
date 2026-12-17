/**
 * A backend path is built from route params, and `encodeURIComponent` leaves
 * `.` and `..` alone, so `new URL('/api/portal/..', base)` would quietly land
 * on a different backend route. Refuse dot segments (also percent-encoded),
 * encoded slashes and backslashes, and anything that is not a local path.
 */
export function isSafeBackendPath(path: string): boolean {
  if (!path.startsWith("/") || path.startsWith("//") || /[\\\u0000- ]/.test(path)) return false;
  const pathname = path.split(/[?#]/, 1)[0];
  if (/%(?:2f|5c)/i.test(pathname)) return false;
  return !pathname.split("/").some(segment => /^(?:\.|%2e){1,2}$/i.test(segment));
}
