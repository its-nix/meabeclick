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
export type VerifiedSettlement = {
  kind: 'settled';
  /** Our `payments.id`, recovered from the provider's order/metadata. */
  chargeId: number;
  /** The provider's unique transaction id (becomes `payments.paid_reference`). */
  processorReference: string;
  /** Settled amount in integer agorot, never taken from the browser. */
  amountAgorot: number;
};

/** An authenticated event that is not a settlement (refund, dispute, failed
 *  attempt, ...). It is acknowledged and never reaches confirmPayment. */
export type VerifiedPaymentEvent = VerifiedSettlement | { kind: 'ignored' };

export interface PaymentProvider {
  /**
   * Verify the provider's signature over the RAW body (with its timestamp
   * tolerance) before trusting any field. Return null for an unsigned,
   * stale or forged request; return { kind: 'ignored' } for an authentic
   * event that is not a successful payment. Must not throw on garbage input.
   */
  verifyWebhook(rawBody: string, headers: Headers): VerifiedPaymentEvent | null;
}

/**
 * The enabled provider, or null (disabled). No adapter exists yet, so this
 * always returns null. The adapter that lands here must be enabled only by an
 * explicit PAYMENTS_PROVIDER setting plus its secret.
 */
export function getPaymentProvider(): PaymentProvider | null {
  return null;
}
