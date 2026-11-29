/**
 * Provider-agnostic webhook handling: verify, then settle through
 * `confirmPayment` (the only place a charge becomes paid; see its header).
 * Pure of HTTP framework types so it is unit-testable; the route is a shim.
 */
import { confirmPayment } from './confirmation.ts';
import type { PaymentProvider } from './provider.ts';

export type WebhookResult = { status: 200 | 400 | 401 | 404 | 409 | 422 | 500 };

export function handlePaymentWebhook(rawBody: string, headers: Headers, provider: PaymentProvider | null): WebhookResult {
  // Disabled: indistinguishable from a route that does not exist.
  if (!provider) return { status: 404 };

  let event;
  try {
    event = provider.verifyWebhook(rawBody, headers);
  } catch {
    event = null;
  }
  if (!event) return { status: 401 };

  const { chargeId, processorReference, amountAgorot } = event;
  if (!Number.isInteger(chargeId) || !Number.isInteger(amountAgorot) || typeof processorReference !== 'string' || !processorReference.trim()) {
    return { status: 400 };
  }

  try {
    // Redelivery is expected: `changed: false` (same reference) is a replay, also 200.
    confirmPayment({ chargeId, source: 'processor', reference: processorReference, amountAgorot });
    return { status: 200 };
  } catch (err) {
    // Reconciliation problems, not retries: non-2xx so the tutor is alerted.
    // Messages come from confirmPayment (confirmation.ts).
    const message = err instanceof Error ? err.message : '';
    if (/unknown charge/.test(message)) return { status: 422 };
    if (/void|does not match|different reference|already used/.test(message)) return { status: 409 };
    if (err instanceof TypeError) return { status: 400 };
    console.error('payment webhook: unexpected failure', err);
    return { status: 500 };
  }
}
