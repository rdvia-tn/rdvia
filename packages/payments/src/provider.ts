/**
 * Payment gateways behind one interface. Adapters translate to the gateway's API and nothing else: what a deposit
 * costs and when a slot is released are decided in @rdvia/shared and the functions. Adapters never log card data,
 * names or phone numbers; amounts are integer millimes (1 TND = 1000 millimes).
 */

export interface CreatePaymentRequest {
  amountMillimes: number;
  /** Our payment id, echoed back by the gateway. Informational only: never trusted to find the payment. */
  trackingId: string;
  /** Where the client lands after paying, or after a failed payment. */
  successUrl: string;
  failUrl: string;
  /** Where the gateway sends the signed payment event. */
  webhookUrl: string;
  /** How long the payment page stays open. */
  timeoutSeconds: number;
}

/** Retryable: network error, timeout, rate limit or a 5xx from the gateway. */
export interface GatewayFailure {
  ok: false;
  retryable: boolean;
  code: string;
}

export type CreatePaymentResult = { ok: true; providerPaymentId: string; link: string } | GatewayFailure;

/** Gateway status mapped to four outcomes. Only `succeeded` means money was taken. */
export type VerifiedStatus = "succeeded" | "pending" | "failed" | "expired";

export interface VerifiedPayment {
  providerPaymentId: string;
  status: VerifiedStatus;
  amountMillimes: number;
  /** Payment method as the gateway names it (card, wallet, …), or null. */
  method: string | null;
}

export type VerifyPaymentResult = { ok: true; payment: VerifiedPayment } | GatewayFailure;

/** A payment webhook event after its signature was checked. Announces an outcome; verify before acting. */
export interface PaymentWebhookEvent {
  /** Unique per payment and event, unchanged on retries: the idempotency key. */
  eventId: string;
  providerPaymentId: string;
  outcome: "succeeded" | "failed";
}

export interface PaymentProvider {
  readonly name: "flouci";
  createPayment(request: CreatePaymentRequest): Promise<CreatePaymentResult>;
  /** Ask the gateway for the payment's current status (the source of truth, not the webhook). */
  verifyPayment(providerPaymentId: string): Promise<VerifyPaymentResult>;
}
