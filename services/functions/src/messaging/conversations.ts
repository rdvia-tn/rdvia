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

/** A call nobody answered: flag the conversation and bring it to the top of the inbox so the team calls back. */
export async function flagMissedCall(ctx: DomainCtx, businessId: string, conversationId: string) {
  const now = Timestamp.fromMillis(ctx.now());
  await paths(ctx.db, businessId)
    .conversations.doc(conversationId)
    .update({
      needsAttention: true,
      handoffReason: "missed_call" satisfies HandoffReason,
      lastMessageAt: now,
      updatedAt: now,
    });
  ctx.log.warn("conversation flagged", { reason: "missed_call" });
}

/**
 * Find or create the client's conversation for a call (ADR-0011), without storing a message. Unlike `storeInbound`,
 * a call never moves `lastInboundAt`: whether a call opens the WhatsApp customer service window is not documented,
 * so free-form messages after a call still need a recent client message.
 */
export async function conversationForCall(
  ctx: DomainCtx,
  businessId: string,
  who: { fromPhone: string | null; fromUserId: string | null; profileName: string | null },
): Promise<{ conversationId: string; conversation: ConversationDoc }> {
  const p = paths(ctx.db, businessId);
  const key = conversationKey(who.fromPhone, who.fromUserId);
  if (!key) throw new DomainError("no_recipient", "Call without caller identity");
  const keyRef = p.conversationKeys.doc(key);

  return ctx.db.runTransaction(async (tx) => {
    const keySnap = await tx.get(keyRef);
    const existingId = (keySnap.data() as ConversationKeyRecord | undefined)?.conversationId;
    const conversationId = existingId ?? ctx.newId();
    const convRef = p.conversations.doc(conversationId);
    const [convSnap, clientSnap] = await Promise.all([
      tx.get(convRef),
      who.fromPhone ? tx.get(p.clients.where("phone", "==", who.fromPhone).limit(1)) : Promise.resolve(null),
    ]);
    const client = clientSnap?.docs[0];
    const existing = convSnap.data() as ConversationDoc | undefined;
    const now = Timestamp.fromMillis(ctx.now());
    if (existing) {
      const patch = {
        ...(who.profileName ? { profileName: who.profileName } : {}),
        ...(who.fromPhone && !existing.clientPhone ? { clientPhone: who.fromPhone } : {}),
        ...(who.fromUserId && !existing.clientUserId ? { clientUserId: who.fromUserId } : {}),
        ...(!existing.clientId && client ? { clientId: client.id } : {}),
      };
      if (Object.keys(patch).length > 0) tx.update(convRef, { ...patch, updatedAt: now });
      return { conversationId, conversation: { ...existing, ...patch } };
    }
    const record: ConversationDoc = {
      channel: "whatsapp",
      clientPhone: who.fromPhone,
      clientUserId: who.fromUserId,
      profileName: who.profileName,
      clientId: client?.id ?? null,
      mode: "ai",
      needsAttention: false,
      handoffReason: null,
      lastInboundAt: null,
      lastInboundMessageId: null,
      lastMessageAt: now,
      lastMessagePreview: "[call]",
      lastMessageDirection: "in",
      unreadCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    tx.create(convRef, record);
    if (!keySnap.exists) tx.create(keyRef, { conversationId, createdAt: now } satisfies ConversationKeyRecord);
    return { conversationId, conversation: record };
  });
}

/**
 * Store one turn of a call as a message of the conversation: what the client said (inbound, as transcribed) or
 * what the assistant said (outbound, `sent` once spoken). Idempotent by message id. Updates the preview and the
 * unread count, never the customer service window (see `conversationForCall`).
 */
export async function storeVoiceTurn(
  ctx: DomainCtx,
  businessId: string,
  conversationId: string,
  messageId: string,
  turn: { direction: "in" | "out"; text: string; callId: string },
): Promise<boolean> {
  const p = paths(ctx.db, businessId);
  const now = Timestamp.fromMillis(ctx.now());
  const message: MessageDoc = {
    direction: turn.direction,
    sender: turn.direction === "in" ? { type: "client" } : { type: "ai" },
    kind: "voice",
    text: turn.text,
    template: null,
    providerType: null,
    status: turn.direction === "in" ? "received" : "sent",
    error: null,
    callId: turn.callId,
    createdAt: now,
    updatedAt: now,
    expireAt: Timestamp.fromMillis(retentionExpiry(ctx.now())),
  };
  try {
    const batch = ctx.db.batch();
    batch.create(p.messages(conversationId).doc(messageId), message);
    batch.update(p.conversations.doc(conversationId), {
      lastMessageAt: now,
      lastMessagePreview: preview(turn.text),
      lastMessageDirection: turn.direction,
      ...(turn.direction === "in" ? { unreadCount: FieldValue.increment(1) } : {}),
      updatedAt: now,
    });
    await batch.commit();
    return true;
  } catch (err) {
    if (typeof err === "object" && err !== null && "code" in err && err.code === 6) return false; // already exists
    throw err;
  }
}
