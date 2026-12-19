/** What a server-side page load passes on to the backend from the visitor's own
 *  request: their session cookie, and the client address Caddy put in the
 *  address header. The backend limits requests per client address and reads it
 *  from that header; without it every page load would look like it came from
 *  the frontend container itself, and share one limit. */
export function forwardVisitorHeaders(
  incoming: Pick<Headers, "get">,
  outgoing: Headers,
  env: Record<string, string | undefined> = process.env,
): void {
  const cookie = incoming.get("cookie");
  if (cookie) outgoing.set("cookie", cookie);
  const header = env.ADDRESS_HEADER || "x-forwarded-for";
  const address = incoming.get(header);
  if (address) outgoing.set(header, address);
}
