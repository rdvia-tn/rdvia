import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Request signing between the functions and the voice worker (ADR-0011), both directions, with the shared secret
 * `VOICE_SHARED_SECRET`. Header `X-Rdvia-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256>` over
 * `<t>.<path>.<raw body>`: the path binds a signature to one endpoint, the timestamp limits replay.
 * `services/voice/rdvia_voice/auth.py` implements the same scheme.
 */
export const VOICE_SIGNATURE_HEADER = "x-rdvia-signature";

/** Signatures older or newer than this are rejected. */
export const VOICE_SIGNATURE_TOLERANCE_S = 300;

const digest = (secret: string, t: string, path: string, body: Uint8Array | string): string =>
  createHmac("sha256", secret)
    .update(`${t}.${path}.`)
    .update(typeof body === "string" ? Buffer.from(body, "utf8") : body)
    .digest("hex");

export function signVoiceRequest(secret: string, path: string, body: Uint8Array | string, nowMs: number): string {
  const t = String(Math.floor(nowMs / 1000));
  return `t=${t},v1=${digest(secret, t, path, body)}`;
}

const parseHeader = (header: string) =>
  new Map(
    header.split(",").map((kv) => {
      const i = kv.indexOf("=");
      return [kv.slice(0, i).trim(), kv.slice(i + 1).trim()] as const;
    }),
  );

export function verifyVoiceRequest(
  secret: string,
  path: string,
  body: Uint8Array | undefined,
  header: string | undefined,
  nowMs: number,
): boolean {
  if (!secret || !body || !header) return false;
  const parts = parseHeader(header);
  const t = parts.get("t");
  const v1 = parts.get("v1");
  if (!t || !/^[0-9]{1,12}$/.test(t) || !v1 || !/^[0-9a-f]{64}$/i.test(v1)) return false;
  if (Math.abs(nowMs / 1000 - Number(t)) > VOICE_SIGNATURE_TOLERANCE_S) return false;
  const expected = Buffer.from(digest(secret, t, path, body), "hex");
  return timingSafeEqual(expected, Buffer.from(v1.toLowerCase(), "hex"));
}

/**
 * Replay key of a header that passed `verifyVoiceRequest`: its v1 MAC, lower-cased (verification accepts either case,
 * so a replay must not slip through by changing it). The MAC covers the timestamp, so a re-signed retry gets a new key.
 */
export function voiceSignatureNonce(header: string): string {
  return (parseHeader(header).get("v1") ?? "").toLowerCase();
}
