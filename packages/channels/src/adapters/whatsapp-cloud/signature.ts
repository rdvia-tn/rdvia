import { createHmac, timingSafeEqual } from "node:crypto";

/** Header Meta signs webhook payloads with: `sha256=<hex HMAC-SHA256 of the payload, keyed with the app secret>`. */
export const SIGNATURE_HEADER = "x-hub-signature-256";

/**
 * Verify a webhook signature on the exact bytes received (before any JSON parsing or re-serialisation).
 * Constant-time comparison. Returns false for a missing, malformed or wrong signature, or an empty secret.
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint
 */
export function verifySignature(rawBody: Uint8Array, header: string | undefined, appSecret: string): boolean {
  if (!appSecret || !header) return false;
  const match = /^sha256=([0-9a-f]{64})$/i.exec(header.trim());
  if (!match?.[1]) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody).digest();
  const received = Buffer.from(match[1], "hex");
  return received.length === expected.length && timingSafeEqual(received, expected);
}

/** Compute the header value for a payload (tests and the local webhook simulator). */
export function signPayload(rawBody: Uint8Array | string, appSecret: string): string {
  return `sha256=${createHmac("sha256", appSecret).update(rawBody).digest("hex")}`;
}

/**
 * Webhook verification request (GET): Meta sends `hub.mode=subscribe`, `hub.verify_token` and `hub.challenge`;
 * answer 200 with the challenge when the token matches, otherwise a 4xx.
 */
export function verifySubscription(
  query: Record<string, unknown>,
  verifyToken: string,
): { status: 200; body: string } | { status: 403; body: string } {
  const mode = query["hub.mode"];
  const token = query["hub.verify_token"];
  const challenge = query["hub.challenge"];
  if (
    verifyToken &&
    mode === "subscribe" &&
    typeof token === "string" &&
    typeof challenge === "string" &&
    safeEqual(token, verifyToken)
  ) {
    return { status: 200, body: challenge };
  }
  return { status: 403, body: "Forbidden" };
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
