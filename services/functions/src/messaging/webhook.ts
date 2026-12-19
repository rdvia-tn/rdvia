import { Timestamp } from "firebase-admin/firestore";
import {
  retentionExpiry,
  type InboundMessageEvent,
  type WebhookEventRecord,
  type WhatsAppNumberRecord,
} from "@rdvia/shared";
import { parseWebhook, SIGNATURE_HEADER, verifySignature, verifySubscription } from "@rdvia/channels";
import type { Deps, DomainCtx } from "../deps.js";
import type { Logger } from "../log.js";
import { globalPaths, sha256 } from "../paths.js";
import { storeInbound } from "./conversations.js";
import { applyStatuses } from "./status.js";
import { handleCallEvent } from "../voice/calls.js";

export interface WebhookRequest {
  method: string;
  query: Record<string, unknown>;
  /** Exact bytes received: the signature is computed over them, never over re-serialised JSON. */
  rawBody: Uint8Array | undefined;
  headers: Record<string, string | string[] | undefined>;
}

export interface WebhookSecrets {
  appSecret: string;
  verifyToken: string;
}

export interface WebhookResponse {
  status: number;
  body: string;
}

/** Firestore gRPC status for "document already exists". */
const ALREADY_EXISTS = 6;

const isAlreadyExists = (err: unknown): boolean =>
  typeof err === "object" && err !== null && "code" in err && err.code === ALREADY_EXISTS;

/** Id of the webhook event for an inbound message: hashed provider id (Meta retries reuse it). */
export const eventIdFor = (providerMessageId: string): string => sha256(`whatsapp:${providerMessageId}`);

/**
 * WhatsApp Cloud API webhook. GET: subscription check. POST: verify `X-Hub-Signature-256` on the raw body, then
 * record call events and queue them for the voice worker (`forwardCall`, ADR-0011), store each inbound message once (event id from the provider message id) in its conversation and enqueue its
 * processing (stored before the delayed task runs, so a burst of messages is answered once); apply
 * delivery statuses inline. Answers 200 quickly; any storage or queue failure answers 500 so Meta retries the
 * whole delivery, and the event ids make that retry harmless.
 */
export async function handleWhatsAppWebhook(
  deps: Deps,
  req: WebhookRequest,
  secrets: WebhookSecrets,
  log: Logger,
  correlationId: string,
): Promise<WebhookResponse> {
  if (req.method === "GET") return verifySubscription(req.query, secrets.verifyToken);
  if (req.method !== "POST") return { status: 405, body: "Method Not Allowed" };

  const header = req.headers[SIGNATURE_HEADER];
  const signature = Array.isArray(header) ? header[0] : header;
  if (!req.rawBody || !secrets.appSecret || !verifySignature(req.rawBody, signature, secrets.appSecret)) {
    log.warn("webhook signature rejected", { hasSignature: signature !== undefined });
    return { status: 401, body: "Invalid signature" };
  }

  let body: unknown;
  try {
    body = JSON.parse(Buffer.from(req.rawBody).toString("utf8"));
  } catch {
    log.warn("webhook body is not JSON");
    return { status: 400, body: "Bad Request" };
  }
  const parsed = parseWebhook(body);
  if (!parsed.ok) {
    // Signed by Meta but not a payload we handle: acknowledge so it is not retried for days.
    log.warn("webhook payload ignored", { reason: parsed.reason });
    return { status: 200, body: "IGNORED" };
  }

  const g = globalPaths(deps.db);
  let queued = 0;
  let duplicates = 0;
  let statuses = 0;
  let calls = 0;
  for (const number of parsed.numbers) {
    const route = (await g.whatsappNumbers.doc(number.phoneNumberId).get()).data() as
      WhatsAppNumberRecord<Timestamp> | undefined;
    if (!route) {
      log.warn("webhook for unknown phone number id", {
        messages: number.messages.length,
        statuses: number.statuses.length,
        calls: number.calls.length,
      });
      continue;
    }
    const scoped = log.with({ businessId: route.businessId });
    // Calls first: Meta gives the business 30 to 60 seconds to answer a connect.
    for (const call of number.calls) {
      const ctx: DomainCtx = { ...deps, actor: { type: "system" }, correlationId, log: scoped };
      await handleCallEvent(ctx, route.businessId, number.phoneNumberId, call);
      calls++;
    }
    for (const message of number.messages) {
      const ctx: DomainCtx = { ...deps, actor: { type: "system" }, correlationId, log: scoped };
      const result = await queueMessage(ctx, route.businessId, number.phoneNumberId, message);
      if (result === "queued") queued++;
      else duplicates++;
    }
    statuses += await applyStatuses(deps, number.statuses, scoped);
  }
  log.info("webhook handled", { queued, duplicates, statuses, calls });
  return { status: 200, body: "EVENT_RECEIVED" };
}

async function queueMessage(
  ctx: DomainCtx,
  businessId: string,
  phoneNumberId: string,
  message: InboundMessageEvent,
): Promise<"queued" | "duplicate"> {
  const eventId = eventIdFor(message.providerMessageId);
  const ref = globalPaths(ctx.db).webhookEvents.doc(eventId);
  const now = ctx.now();
  const event: WebhookEventRecord<Timestamp> = {
    provider: "whatsapp",
    kind: "message",
    businessId,
    phoneNumberId,
    message,
    status: "queued",
    receivedAt: Timestamp.fromMillis(now),
    updatedAt: Timestamp.fromMillis(now),
    expireAt: Timestamp.fromMillis(retentionExpiry(now)),
  };
  try {
    await ref.create(event);
  } catch (err) {
    if (isAlreadyExists(err)) return "duplicate";
    throw err;
  }
  try {
    await storeInbound(ctx, businessId, eventId, message);
    await ctx.enqueueInbound({ eventId });
  } catch (err) {
    // Without a task nobody would answer: remove the event so Meta's retry stores and enqueues it again (storing
    // the message is idempotent, keyed by the event id).
    await ref.delete();
    ctx.log.error("inbound queueing failed", { eventId, error: err instanceof Error ? err.message : String(err) });
    throw err;
  }
  return "queued";
}
