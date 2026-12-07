import { FieldValue, Timestamp } from "firebase-admin/firestore";
import {
  preview,
  retentionExpiry,
  type ClientRecord,
  type ConversationRecord,
  type HandoffReason,
  type InboundMessageEvent,
  type MessageRecord,
} from "@rdvia/shared";
import type { DomainCtx } from "../deps.js";
import { DomainError } from "../errors.js";
import { conversationKey, paths } from "../paths.js";

export type ConversationDoc = ConversationRecord<Timestamp>;
export type MessageDoc = MessageRecord<Timestamp>;

/** Server-only index from a client identity (hashed) to their conversation. */
export interface ConversationKeyRecord {
  conversationId: string;
  createdAt: Timestamp;
}

/** Text shown in the inbox list and passed to the agent for non-text messages. */
export const placeholderFor = (type: string): string => `[${type}]`;

/**
 * Store one inbound message: find or create the client's conversation (one per phone number, or per WhatsApp
 * user id when no number is sent), add the message with the webhook event id as document id (a retried task
 * does not store it twice) and update the conversation's window anchor, preview and unread count.
 */
export async function storeInbound(
  ctx: DomainCtx,
  businessId: string,
  eventId: string,
  m: InboundMessageEvent,
): Promise<{ conversationId: string; created: boolean }> {
  const p = paths(ctx.db, businessId);
  const key = conversationKey(m.fromPhone, m.fromUserId);
  if (!key) throw new DomainError("no_recipient", "Inbound message without sender identity");
  const keyRef = p.conversationKeys.doc(key);

  return ctx.db.runTransaction(async (tx) => {
    const keySnap = await tx.get(keyRef);
    const existingId = (keySnap.data() as ConversationKeyRecord | undefined)?.conversationId;
    const conversationId = existingId ?? ctx.newId();
    const convRef = p.conversations.doc(conversationId);
    const msgRef = p.messages(conversationId).doc(eventId);
    const [convSnap, msgSnap, clientSnap] = await Promise.all([
      tx.get(convRef),
      tx.get(msgRef),
      m.fromPhone ? tx.get(p.clients.where("phone", "==", m.fromPhone).limit(1)) : Promise.resolve(null),
    ]);
    if (msgSnap.exists) return { conversationId, created: false };

    const now = Timestamp.fromMillis(ctx.now());
    const sentAt = Timestamp.fromMillis(m.sentAt);
    const supported = m.type === "text" && m.text !== null;
    const message: MessageDoc = {
      direction: "in",
      sender: { type: "client" },
      kind: supported ? "text" : "unsupported",
      text: supported ? m.text : null,
      template: null,
      providerType: supported ? null : m.type,
      status: "received",
      error: null,
      createdAt: now,
      updatedAt: now,
      expireAt: Timestamp.fromMillis(retentionExpiry(ctx.now())),
    };
    const shown = supported && m.text !== null ? preview(m.text) : placeholderFor(m.type);
    const client = clientSnap?.docs[0];
    const conv = convSnap.data() as ConversationDoc | undefined;

    if (!conv) {
      const record: ConversationDoc = {
        channel: "whatsapp",
        clientPhone: m.fromPhone,
        clientUserId: m.fromUserId,
        profileName: m.profileName,
        clientId: client?.id ?? null,
        mode: "ai",
        needsAttention: false,
        handoffReason: null,
        lastInboundAt: sentAt,
        lastInboundMessageId: eventId,
        lastMessageAt: now,
        lastMessagePreview: shown,
        lastMessageDirection: "in",
        unreadCount: 1,
        createdAt: now,
        updatedAt: now,
      };
      tx.create(convRef, record);
      if (!keySnap.exists) tx.create(keyRef, { conversationId, createdAt: now } satisfies ConversationKeyRecord);
    } else {
      // Out-of-order delivery: only a newer message moves the window anchor and becomes the one to answer.
      const newer = !conv.lastInboundAt || m.sentAt >= conv.lastInboundAt.toMillis();
      tx.update(convRef, {
        ...(newer ? { lastInboundAt: sentAt, lastInboundMessageId: eventId } : {}),
        ...(m.profileName ? { profileName: m.profileName } : {}),
        ...(m.fromPhone && !conv.clientPhone ? { clientPhone: m.fromPhone } : {}),
        ...(m.fromUserId && !conv.clientUserId ? { clientUserId: m.fromUserId } : {}),
        ...(!conv.clientId && client ? { clientId: client.id } : {}),
        lastMessageAt: now,
        lastMessagePreview: shown,
        lastMessageDirection: "in",
        unreadCount: FieldValue.increment(1),
        updatedAt: now,
      });
    }
    tx.create(msgRef, message);
    return { conversationId, created: !conv };
  });
}

export async function loadConversation(ctx: DomainCtx, businessId: string, conversationId: string) {
  const snap = await paths(ctx.db, businessId).conversations.doc(conversationId).get();
  const conv = snap.data() as ConversationDoc | undefined;
  if (!conv) throw new DomainError("not_found", "Conversation not found");
  return conv;
}

export async function loadClient(ctx: DomainCtx, businessId: string, clientId: string | null) {
  if (!clientId) return null;
  const snap = await paths(ctx.db, businessId).clients.doc(clientId).get();
  return (snap.data() as ClientRecord<Timestamp> | undefined) ?? null;
}

/** Hand the conversation to the team: the AI stops answering until a member switches it back. */
export async function handoff(
  ctx: DomainCtx,
  businessId: string,
  conversationId: string,
  reason: HandoffReason,
): Promise<void> {
  await paths(ctx.db, businessId)
    .conversations.doc(conversationId)
    .update({
      mode: "human",
      needsAttention: true,
      handoffReason: reason,
      updatedAt: Timestamp.fromMillis(ctx.now()),
    });
  ctx.log.info("conversation handed off", { reason });
}

/** Flag a conversation for the team without changing who answers (failed send, unsupported content). */
export async function flag(ctx: DomainCtx, businessId: string, conversationId: string, reason: HandoffReason) {
  await paths(ctx.db, businessId)
    .conversations.doc(conversationId)
    .update({
      needsAttention: true,
      handoffReason: reason,
      updatedAt: Timestamp.fromMillis(ctx.now()),
    });
  ctx.log.warn("conversation flagged", { reason });
}
