/**
 * Inbound payment-processor webhook (POST). Inert: with no provider enabled
 * (see $server/payments/provider.ts) it answers 404. The body is read RAW,
 * because signatures are computed over the exact bytes.
 *
 * No session or CSRF gate applies: the API runtime only reads cookies, and
 * its origin check (rejectCrossSiteForm in runtime-http.ts) covers
 * form-encoded content types only, so a JSON webhook passes. An adapter whose provider posts form-encoded bodies
 * would need that check relaxed for this path when it is written.
 */
import { getPaymentProvider } from '$server/payments/provider.ts';
import { handlePaymentWebhook } from '$server/payments/webhook.ts';
import type { RequestHandler } from '$server/runtime-responses.ts';

export const POST: RequestHandler = async ({ request }) => {
  const provider = getPaymentProvider();
  if (!provider) return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  const { status } = handlePaymentWebhook(await request.text(), request.headers, provider);
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
};
