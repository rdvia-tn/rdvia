import { Timestamp } from "firebase-admin/firestore";
import { canSend, serviceWindow, type Command, type CommandResults } from "@rdvia/shared";
import type { Ctx } from "../deps.js";
import { loadBusiness } from "../domain/schedule.js";
import { DomainError } from "../errors.js";
import { loadConversation } from "../messaging/conversations.js";
import { deliver, recordOutbound } from "../messaging/outbound.js";
import { paths } from "../paths.js";

type Cmd<T extends Command["type"]> = Extract<Command, { type: T }>;

/**
 * A member replies from the inbox. Free text is only allowed inside the 24-hour customer service window (checked
 * in the domain before calling the provider). Replying takes the conversation over: the AI stops answering.
 */
export async function replyToConversation(
  ctx: Ctx,
  cmd: Cmd<"conversation.reply">,
): Promise<CommandResults["conversation.reply"]> {
  const p = paths(ctx.db, cmd.businessId);
  const [conv, business] = await Promise.all([
    loadConversation(ctx, cmd.businessId, cmd.conversationId),
    loadBusiness(p),
  ]);
  const content = { kind: "text" as const, text: cmd.text };
  const decision = canSend(content, serviceWindow(conv.lastInboundAt?.toMillis() ?? null, ctx.now()));
  if (!decision.ok) {
    throw new DomainError(
      decision.reason === "window_closed" ? "window_closed" : "send_failed",
      `Cannot send: ${decision.reason}`,
    );
  }
  const from = business.whatsapp?.phoneNumberId;
  if (!from || !conv.clientPhone) throw new DomainError("no_recipient", "No WhatsApp number to send from or to");

  const messageId = ctx.newId();
  await recordOutbound(
    ctx,
    cmd.businessId,
    cmd.conversationId,
    messageId,
    { type: "member", uid: ctx.caller.uid },
    content,
  );
  await p.conversations.doc(cmd.conversationId).update({
    mode: "human",
    needsAttention: false,
    unreadCount: 0,
    updatedAt: Timestamp.fromMillis(ctx.now()),
  });
  const result = await deliver(
    ctx,
    { businessId: cmd.businessId, conversationId: cmd.conversationId, messageId },
    { from, to: conv.clientPhone, content },
    true,
  );
  if (!result.ok) {
    throw new DomainError(result.windowClosed ? "window_closed" : "send_failed", `Send failed: ${result.code}`);
  }
  return { messageId };
}

/** Switch who answers: `human` (a member) or `ai`. Either way the team has seen it. */
export async function setConversationMode(ctx: Ctx, cmd: Cmd<"conversation.setMode">) {
  const ref = paths(ctx.db, cmd.businessId).conversations.doc(cmd.conversationId);
  await ctx.db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new DomainError("not_found", "Conversation not found");
    tx.update(ref, {
      mode: cmd.mode,
      needsAttention: false,
      ...(cmd.mode === "ai" ? { handoffReason: null } : {}),
      updatedAt: Timestamp.fromMillis(ctx.now()),
    });
  });
  ctx.log.info("conversation mode set", { conversationId: cmd.conversationId, mode: cmd.mode });
  return { ok: true as const };
}

export async function markConversationRead(ctx: Ctx, cmd: Cmd<"conversation.markRead">) {
  const ref = paths(ctx.db, cmd.businessId).conversations.doc(cmd.conversationId);
  await ctx.db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new DomainError("not_found", "Conversation not found");
    tx.update(ref, { unreadCount: 0 });
  });
  return { ok: true as const };
}
