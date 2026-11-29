/**
 * Payment provider boundary. INERT: no provider has been chosen, and real
 * charges must not be activated until the provider and the refund /
 * cancellation policy are decided (PRODUCT.md). Choosing a provider later
 * means writing one `PaymentProvider` adapter and returning it from
 * `getPaymentProvider`; nothing else here changes.
 *
 * Refunds are deliberately NOT part of this interface: they are blocked on a
 * policy decision.
 */

/** A settlement the provider has authenticated, in our terms. */
export type VerifiedPaymentEvent = {
  /** Our `payments.id`, recovered from the provider's order/metadata. */
  chargeId: number;
  /** The provider's unique transaction id (becomes `payments.paid_reference`). */
  processorReference: string;
  /** Settled amount in integer agorot, never taken from the browser. */
  amountAgorot: number;
};

export interface PaymentProvider {
  /**
   * Verify the provider's signature over the RAW body (with its timestamp
   * tolerance) before trusting any field. Return null for an unsigned,
   * stale, forged or irrelevant request. Must not throw on garbage input.
   */
  verifyWebhook(rawBody: string, headers: Headers): VerifiedPaymentEvent | null;
  /** Optional hosted-checkout URL for a charge. */
  createCheckout?(charge: { chargeId: number; amountAgorot: number }): Promise<string>;
}

/**
 * The enabled provider, or null (disabled). Enabling needs an explicit
 * PAYMENTS_PROVIDER naming an adapter plus its secret. No adapter exists yet,
 * so this always returns null.
 */
export function getPaymentProvider(_env: Record<string, string | undefined> = process.env): PaymentProvider | null {
  return null;
}
