import { Timestamp } from "firebase-admin/firestore";
import { canSend, serviceWindow, type Language, type OutboundContent } from "@rdvia/shared";
import type { SendResult } from "@rdvia/channels";
import type { DomainCtx } from "../deps.js";
import { conversationKey, paths } from "../paths.js";
import { flag, type ConversationDoc, type ConversationKeyRecord, type MessageDoc } from "./conversations.js";
import { deliver, recordOutbound } from "./outbound.js";

/**
 * The client's WhatsApp conversation, created when the business writes first (a reminder to a client booked from
 * the dashboard). Same key as inbound messages (hashed phone number), so a later reply lands in the same thread.
 */
export async function ensureConversation(
  ctx: DomainCtx,
  businessId: string,
  phone: string,
  clientId: string,
): Promise<{ conversationId: string; conversation: ConversationDoc }> {
  const p = paths(ctx.db, businessId);
  const key = conversationKey(phone, null);
  if (!key) throw new Error("conversation key needs a phone number");
  const keyRef = p.conversationKeys.doc(key);
  return ctx.db.runTransaction(async (tx) => {
    const keySnap = await tx.get(keyRef);
    const existingId = (keySnap.data() as ConversationKeyRecord | undefined)?.conversationId;
    if (existingId) {
      const ref = p.conversations.doc(existingId);
      const conv = (await tx.get(ref)).data() as ConversationDoc | undefined;
      if (conv) {
        if (!conv.clientId) tx.update(ref, { clientId, updatedAt: Timestamp.fromMillis(ctx.now()) });
        return { conversationId: existingId, conversation: { ...conv, clientId: conv.clientId ?? clientId } };
      }
    }
    const now = Timestamp.fromMillis(ctx.now());
    const conversationId = existingId ?? ctx.newId();
    const conversation: ConversationDoc = {
      channel: "whatsapp",
      clientPhone: phone,
      clientUserId: null,
      profileName: null,
      clientId,
      mode: "ai",
      needsAttention: false,
      handoffReason: null,
      lastInboundAt: null,
      lastInboundMessageId: null,
      lastMessageAt: now,
      lastMessagePreview: "",
      lastMessageDirection: "out",
      unreadCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    tx.create(p.conversations.doc(conversationId), conversation);
    if (!keySnap.exists) tx.create(keyRef, { conversationId, createdAt: now } satisfies ConversationKeyRecord);
    return { conversationId, conversation };
  });
}

export type NotifyOutcome =
  | { status: "sent" | "already_sent"; conversationId: string; messageId: string }
  | { status: "window_closed" | "not_linked"; conversationId: string | null }
  | { status: "failed"; conversationId: string; messageId: string; result: Extract<SendResult, { ok: false }> };

/**
 * Send a business-initiated message to a client: in their conversation, idempotent by `messageId` (a retried task
 * does not send twice), allowed by the 24-hour window rule (`canSend`: free text only inside it, templates always).
 * A failure that is final (not retryable, or `final`) flags the conversation for the team.
 */
export async function notifyClient(
  ctx: DomainCtx,
  target: { businessId: string; clientId: string; phone: string; from: string | null },
  content: OutboundContent,
  messageId: string,
  final: boolean,
): Promise<NotifyOutcome> {
  if (!target.from) return { status: "not_linked", conversationId: null };
  const { conversationId, conversation } = await ensureConversation(
    ctx,
    target.businessId,
    target.phone,
    target.clientId,
  );
  const window = serviceWindow(conversation.lastInboundAt?.toMillis() ?? null, ctx.now());
  if (!canSend(content, window).ok) return { status: "window_closed", conversationId };

  const ref = paths(ctx.db, target.businessId).messages(conversationId).doc(messageId);
  const existing = (await ref.get()).data() as MessageDoc | undefined;
  if (existing && existing.status !== "pending") {
    return existing.status === "failed"
      ? {
          status: "failed",
          conversationId,
          messageId,
          result: {
            ok: false,
            retryable: false,
            windowClosed: false,
            code: existing.error?.code ?? "failed",
            title: "",
          },
        }
      : { status: "already_sent", conversationId, messageId };
  }
  if (!existing) await recordOutbound(ctx, target.businessId, conversationId, messageId, { type: "system" }, content);
  const result = await deliver(
    ctx,
    { businessId: target.businessId, conversationId, messageId },
    { from: target.from, to: target.phone, content },
    final,
  );
  if (result.ok) return { status: "sent", conversationId, messageId };
  if (!result.retryable || final) await flag(ctx, target.businessId, conversationId, "error");
  return { status: "failed", conversationId, messageId, result };
}

/** Short system notices to clients, in their language. `{date}` and `{time}` are local to the business. */
export const NOTICES = {
  depositPaid: {
    fr: "Paiement reçu ✅ Votre rendez-vous du {date} à {time} est confirmé.",
    ar: "وصلنا الدفع ✅ موعدك نهار {date} على {time} مؤكّد.",
    en: "Payment received ✅ Your appointment on {date} at {time} is confirmed.",
  },
  holdExpired: {
    fr: "L'acompte n'a pas été payé à temps : le créneau du {date} à {time} a été libéré. Écrivez-nous pour reprendre rendez-vous.",
    ar: "ما تخلّصش العربون في الوقت، الموعد متاع {date} على {time} تفسخ. ابعثلنا ميساج باش تاخو موعد جديد.",
    en: "The deposit wasn't paid in time, so the slot on {date} at {time} was released. Message us to book again.",
  },
} as const satisfies Record<string, Record<Language, string>>;

export function fillNotice(template: string, values: { date: string; time: string }): string {
  return template.replace("{date}", values.date).replace("{time}", values.time);
}
