import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { legacyRedirect } from "./lib/legacy-redirects";

export function proxy(request: NextRequest) {
  // Old links (bookmarks, emails, campaign posts) first: they never reach a page.
  const old = legacyRedirect(request.nextUrl.pathname, request.nextUrl.search);
  if (old) {
    const response = NextResponse.redirect(new URL(old.location, request.url), old.status);
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
  const requestHeaders = new Headers(request.headers);
  if (process.env.NODE_ENV !== "production") return NextResponse.next({ request: { headers: requestHeaders } });

  const nonce = randomBytes(18).toString("base64");
  const policy = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}'`,
    `style-src-elem 'self' 'nonce-${nonce}'`,
    "style-src-attr 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data:",
    "connect-src 'self'",
    "frame-ancestors 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self' https://accounts.google.com",
  ].join("; ");

  requestHeaders.set("content-security-policy", policy);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("content-security-policy", policy);
  return response;
}

// Leave upload bodies streaming to their routes. Next's proxy clones and may
// truncate streams before the route can return a 413: the booking form, the
// report PDF, answer uploads (practice/homework/<id>/files) and the lesson
// agent's nightly copy (agent/backup).
// File downloads are skipped too: the proxy's page policy would replace
// their own `sandbox` policy, and they are not HTML, so need no nonce.
export const config = {
  matcher: ["/((?!_next/|healthz$|agent/|book/submit$|tutor/report/[^/]+/submit$|files/|tutor/bookings/[^/]+/files$|practice/homework/[^/]+/files$).*)"],
};
