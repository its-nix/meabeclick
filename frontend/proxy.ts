import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { driveConnectionErrorCodes } from "../src/lib/frontend-tutor-contract";

const connectionErrors = new Set<string>(driveConnectionErrorCodes);

export function proxy(request: NextRequest) {
  const requestHeaders = new Headers(request.headers);
  const path = request.nextUrl.pathname;
  const connectionError = request.nextUrl.searchParams.getAll("connectionError");
  if (path === "/app/library/connection" && connectionError.some(code => !connectionErrors.has(code))) {
    return NextResponse.redirect(new URL(path, process.env.ORIGIN ?? request.url), {
      status: 303,
      headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
    });
  }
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

// Leave API request bodies streaming to the HTTP runtime. Next's proxy
// clones and may truncate streams before the route can return a 413.
// Answer uploads (practice/homework/<id>/files) stream the same way.
// File downloads are skipped too: the proxy's page policy would replace
// their own `sandbox` policy, and they are not HTML, so need no nonce.
export const config = {
  matcher: ["/((?!_next/|api/|auth/google/|product-analytics/|onboarding/submit$|book/submit$|tutor/report/[^/]+/submit$|files/|tutor/bookings/[^/]+/files$|practice/homework/[^/]+/files$|app/(?:native-review-activities(?:/|$)|student/games/[^/]+/[^/]+$|tutor-setup/callback$)).*)"],
};
