import { Timestamp } from "firebase-admin/firestore";
import {
  preview,
  retentionExpiry,
  type MessageSender,
  type OutboundContent,
  type ProviderMessageRecord,
} from "@rdvia/shared";
import type { SendResult } from "@rdvia/channels";
import type { DomainCtx } from "../deps.js";
import { globalPaths, paths, sha256 } from "../paths.js";
import type { MessageDoc } from "./conversations.js";

/**
 * Record an outbound message as `pending` together with the conversation preview, before sending. The document
 * id makes it idempotent: the AI reply to inbound event E is always `r_E`, so a retried task finds it.
 */
export async function recordOutbound(
  ctx: DomainCtx,
  businessId: string,
  conversationId: string,
  messageId: string,
  sender: MessageSender,
  content: OutboundContent,
): Promise<void> {
  const p = paths(ctx.db, businessId);
  const now = Timestamp.fromMillis(ctx.now());
  const message: MessageDoc = {
    direction: "out",
    sender,
    kind: content.kind,
    text: content.kind === "text" ? content.text : null,
    template:
      content.kind === "template"
        ? { name: content.name, language: content.language, params: [...content.params] }
        : null,
    providerType: null,
    status: "pending",
    error: null,
    createdAt: now,
    updatedAt: now,
    expireAt: Timestamp.fromMillis(retentionExpiry(ctx.now())),
  };
  const batch = ctx.db.batch();
  batch.create(p.messages(conversationId).doc(messageId), message);
  batch.update(p.conversations.doc(conversationId), {
    lastMessageAt: now,
    lastMessagePreview: content.kind === "text" ? preview(content.text) : `[${content.name}]`,
    lastMessageDirection: "out",
    updatedAt: now,
  });
  await batch.commit();
}

/**
 * Send a recorded message through the channel and store the outcome. Success: status `sent` and an index from
 * the provider message id (hashed) for status webhooks. A retryable failure leaves it `pending` unless `final`
 * (the caller retries); any other failure marks it `failed` with the provider error code.
 */
export async function deliver(
  ctx: DomainCtx,
  target: { businessId: string; conversationId: string; messageId: string },
  request: { from: string; to: string; content: OutboundContent },
  final: boolean,
): Promise<SendResult> {
  const p = paths(ctx.db, target.businessId);
  const ref = p.messages(target.conversationId).doc(target.messageId);
  const result = await ctx.channel().send(request);
  const now = Timestamp.fromMillis(ctx.now());

  if (result.ok) {
    const index: ProviderMessageRecord<Timestamp> = {
      ...target,
      createdAt: now,
      expireAt: Timestamp.fromMillis(retentionExpiry(ctx.now())),
    };
    const batch = ctx.db.batch();
    batch.update(ref, { status: "sent", updatedAt: now });
    batch.set(globalPaths(ctx.db).providerMessages.doc(sha256(result.providerMessageId)), index);
    await batch.commit();
    ctx.log.info("message sent", { messageId: target.messageId });
    return result;
  }

  ctx.log.warn("message send failed", {
    messageId: target.messageId,
    providerCode: result.code,
    retryable: result.retryable,
    windowClosed: result.windowClosed,
  });
  if (!result.retryable || final) {
    await ref.update({ status: "failed", error: { code: result.code, title: result.title }, updatedAt: now });
  }
  return result;
}
