import { createHmac, timingSafeEqual } from "node:crypto";
import type { PaymentWebhookEvent } from "../../provider.js";

/**
 * Flouci payment webhooks, version 2 (https://docs.flouci.com, Payment Webhooks): a POST with a JSON
 * `payment.succeeded` / `payment.failed` event and `X-Flouci-Signature: t=<unix seconds>,v1=<hex>`, where v1 is
 * HMAC-SHA256 keyed with the app's private token over `<t>.<raw body>`. Retried up to 5 times while the endpoint
 * does not answer 2xx; a retry can arrive twice, so handlers are idempotent on `event_id`.
 */
export const FLOUCI_SIGNATURE_HEADER = "x-flouci-signature";

/** Reject signatures older (or further in the future) than this, against replays. The docs' sample uses 300 s. */
export const SIGNATURE_TOLERANCE_SECONDS = 300;

export function verifyFlouciSignature(
  rawBody: Uint8Array,
  header: string | undefined,
  privateKey: string,
  nowSeconds: number,
  toleranceSeconds = SIGNATURE_TOLERANCE_SECONDS,
): boolean {
  if (!privateKey || !header) return false;
  const parts = new Map(
    header.split(",").map((p) => {
      const i = p.indexOf("=");
      return [p.slice(0, i).trim(), p.slice(i + 1).trim()] as const;
    }),
  );
  const t = parts.get("t");
  const v1 = parts.get("v1");
  if (!t || !/^\d{1,12}$/.test(t) || !v1 || !/^[0-9a-f]{64}$/i.test(v1)) return false;
  if (Math.abs(nowSeconds - Number(t)) > toleranceSeconds) return false;
  const expected = createHmac("sha256", privateKey).update(`${t}.`).update(rawBody).digest();
  const received = Buffer.from(v1, "hex");
  return received.length === expected.length && timingSafeEqual(received, expected);
}

/** Header value for a payload (tests and the local mock gateway). */
export function signFlouciPayload(rawBody: Uint8Array | string, privateKey: string, nowSeconds: number): string {
  const t = String(Math.floor(nowSeconds));
  return `t=${t},v1=${createHmac("sha256", privateKey).update(`${t}.`).update(rawBody).digest("hex")}`;
}

const EVENTS: Readonly<Record<string, PaymentWebhookEvent["outcome"]>> = {
  "payment.succeeded": "succeeded",
  "payment.failed": "failed",
};

/** Parse a verified v2 event body. Null for anything else (unknown event types are acknowledged and ignored). */
export function parseFlouciEvent(json: unknown): PaymentWebhookEvent | null {
  if (json === null || typeof json !== "object") return null;
  const e = json as Record<string, unknown>;
  const outcome = typeof e.event === "string" ? EVENTS[e.event] : undefined;
  if (!outcome || typeof e.event_id !== "string" || typeof e.payment_id !== "string") return null;
  if (!e.event_id || !e.payment_id) return null;
  return { eventId: e.event_id, providerPaymentId: e.payment_id, outcome };
}
