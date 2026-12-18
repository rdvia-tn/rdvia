import { Timestamp } from "firebase-admin/firestore";
import { MAX_TEXT_LENGTH, type HandoffReason, type WebhookEventRecord } from "@rdvia/shared";
import {
  FALLBACK_REPLY,
  renderBusinessContext,
  renderTurnContext,
  runAgentTurn,
  type AgentToolHandlers,
  type LlmMessage,
} from "@rdvia/agent";
import type { Deps, DomainCtx, InboundTask } from "../deps.js";
import { businessEntitlements } from "../domain/billing.js";
import { loadBusiness, type BusinessDoc } from "../domain/schedule.js";
import type { Logger } from "../log.js";
import { globalPaths, paths } from "../paths.js";
import { agentTools, type ToolScope } from "./agentTools.js";
import { businessView, turnView } from "./context.js";
import {
  flag,
  handoff,
  loadClient,
  loadConversation,
  placeholderFor,
  storeInbound,
  type ConversationDoc,
  type MessageDoc,
} from "./conversations.js";
import { deliver, recordOutbound } from "./outbound.js";
import { deadLetterRecord, RetryableError, type TaskAttempt } from "../tasks.js";

export const INBOUND_QUEUE = "processInbound";

/** Messages of history given to the agent (most recent). */
export const HISTORY_LIMIT = 20;

export { RetryableError, type TaskAttempt } from "../tasks.js";

type EventDoc = WebhookEventRecord<Timestamp>;

export type InboundOutcome =
  | "skipped"
  | "superseded"
  | "human_mode"
  | "not_linked"
  | "ai_paused"
  | "no_phone"
  | "unsupported"
  | "replied"
  | "already_replied";

/**
 * Task handler for one inbound message (already stored by the webhook; storing again is a no-op): then (unless a newer message
 * arrived, a person handles the conversation, or the message cannot be answered) run the agent and send its
 * reply. Safe to run more than once for the same event. On the last allowed attempt a failure is written to the
 * dead-letter collection and the conversation is flagged, instead of being retried again.
 */
export async function processInbound(
  deps: Deps,
  task: InboundTask,
  attempt: TaskAttempt,
  correlationId: string,
  baseLog: Logger,
): Promise<InboundOutcome> {
  const eventRef = globalPaths(deps.db).webhookEvents.doc(task.eventId);
  const event = (await eventRef.get()).data() as EventDoc | undefined;
  if (event?.status !== "queued") {
    baseLog.info("inbound event skipped", { eventId: task.eventId, status: event?.status ?? "missing" });
    return "skipped";
  }
  const log = baseLog.with({ businessId: event.businessId });
  const ctx: DomainCtx = { ...deps, actor: { type: "ai" }, correlationId, log };
  let conversationId: string | null = null;

  try {
    const stored = await storeInbound(ctx, event.businessId, task.eventId, event.message);
    conversationId = stored.conversationId;
    const outcome = await answer({ ...ctx, log: log.with({ conversationId }) }, event, task.eventId, conversationId);
    await eventRef.update({ status: "done", updatedAt: Timestamp.fromMillis(deps.now()) });
    log.info("inbound processed", { eventId: task.eventId, conversationId, outcome, attempt: attempt.retryCount });
    return outcome;
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    const last = attempt.retryCount + 1 >= attempt.maxAttempts;
    log.error("inbound processing failed", {
      eventId: task.eventId,
      conversationId,
      attempt: attempt.retryCount,
      last,
      error,
    });
    if (!last) throw err;
    await deadLetter(ctx, event, task, attempt, error, conversationId);
    return "skipped";
  }
}

async function deadLetter(
  ctx: DomainCtx,
  event: EventDoc,
  task: InboundTask,
  attempt: TaskAttempt,
  error: string,
  conversationId: string | null,
): Promise<void> {
  const g = globalPaths(ctx.db);
  const now = Timestamp.fromMillis(ctx.now());
  const record = deadLetterRecord(
    ctx,
    INBOUND_QUEUE,
    { eventId: task.eventId, businessId: event.businessId, ...(conversationId ? { conversationId } : {}) },
    error,
    attempt,
  );
  const batch = ctx.db.batch();
  batch.create(g.deadLetters.doc(ctx.newId()), record);
  batch.update(g.webhookEvents.doc(task.eventId), { status: "dead", updatedAt: now });
  await batch.commit();
  if (conversationId) await flag(ctx, event.businessId, conversationId, "error");
}

async function answer(ctx: DomainCtx, event: EventDoc, eventId: string, conversationId: string) {
  const { businessId } = event;
  const conv = await loadConversation(ctx, businessId, conversationId);
  // Debounce: when the client sent several messages in a row, only the task of the newest answers (it sees all).
  if (conv.lastInboundMessageId !== eventId) return "superseded";
  if (conv.mode === "human") return "human_mode";

  const business = await loadBusiness(paths(ctx.db, businessId));
  const from = business.whatsapp?.phoneNumberId;
  if (!from) {
    ctx.log.warn("business has no linked WhatsApp number");
    return "not_linked";
  }
  if (!businessEntitlements(business, ctx.now()).aiEnabled) {
    // Subscription suspended (ADR-0015): no automatic reply; the team sees the message in the inbox.
    await flag(ctx, businessId, conversationId, "ai_paused");
    return "ai_paused";
  }
  if (!conv.clientPhone) {
    // Sending to a user known only by WhatsApp user id is not confirmed in the Cloud API docs: a person handles it.
    await flag(ctx, businessId, conversationId, "no_phone_number");
    return "no_phone";
  }

  const replyId = `r_${eventId}`;
  const replyRef = paths(ctx.db, businessId).messages(conversationId).doc(replyId);
  const existing = (await replyRef.get()).data() as MessageDoc | undefined;
  if (existing && existing.status !== "pending") return "already_replied";

  let text: string;
  let outcome: InboundOutcome = "replied";
  if (existing?.text) {
    text = existing.text; // Retry after a send failure: resend, do not run the agent again.
  } else {
    const client = await loadClient(ctx, businessId, conv.clientId);
    const lang = client?.preferredLanguage ?? business.defaultLanguage;
    if (event.message.type !== "text" || event.message.text === null) {
      await handoff(ctx, businessId, conversationId, "unsupported_message");
      text = FALLBACK_REPLY[lang];
      outcome = "unsupported";
    } else {
      const { reply } = await runAgent(ctx, business, businessId, conversationId, conv, client);
      text = reply ?? FALLBACK_REPLY[lang];
    }
    await recordOutbound(
      ctx,
      businessId,
      conversationId,
      replyId,
      { type: "ai" },
      {
        kind: "text",
        text: text.slice(0, MAX_TEXT_LENGTH),
      },
    );
  }

  const result = await deliver(
    ctx,
    { businessId, conversationId, messageId: replyId },
    { from, to: conv.clientPhone, content: { kind: "text", text: text.slice(0, MAX_TEXT_LENGTH) } },
    false,
  );
  if (!result.ok) {
    if (result.retryable) throw new RetryableError(`send failed: ${result.code}`);
    await flag(ctx, businessId, conversationId, "error");
  } else {
    // Blue ticks once answered; best effort.
    await ctx
      .channel()
      .markRead(from, event.message.providerMessageId)
      .catch(() => false);
  }
  return outcome;
}

export interface AgentRunOptions {
  /** `voice`: a call turn; adds the spoken-reply rules (ADR-0011). */
  channel?: "chat" | "voice";
  /** Replace or wrap tool handlers for this channel (voice sends payment links by message). */
  wrapTools?: (handlers: AgentToolHandlers, scope: ToolScope) => AgentToolHandlers;
}

/**
 * Run one agent turn on the conversation's recent history. `reply` is null when the fallback must be used (the
 * conversation was handed off because the agent could not answer); `handedOff` is true whenever the conversation
 * went to the team during the turn, including through the handoff tool.
 */
export async function runAgent(
  ctx: DomainCtx,
  business: BusinessDoc,
  businessId: string,
  conversationId: string,
  conv: ConversationDoc,
  client: Awaited<ReturnType<typeof loadClient>>,
  opts: AgentRunOptions = {},
): Promise<{ reply: string | null; handedOff: boolean }> {
  const p = paths(ctx.db, businessId);
  const view = await businessView(p, business, ctx.now());
  const [turn, recent] = await Promise.all([
    turnView(p, business, view, conv, client, ctx.now()),
    p.messages(conversationId).orderBy("createdAt", "desc").limit(HISTORY_LIMIT).get(),
  ]);
  const history = toHistory(recent.docs.map((d) => d.data() as MessageDoc).reverse());
  if (history.length === 0) return { reply: null, handedOff: false };

  const scope: ToolScope = { businessId, conversationId, business, view, conversation: { ...conv } };
  const handlers = agentTools(ctx, scope);
  const result = await runAgentTurn({
    provider: ctx.llm(),
    handlers: opts.wrapTools ? opts.wrapTools(handlers, scope) : handlers,
    businessContext: renderBusinessContext(view.snapshot),
    turnContext: renderTurnContext(opts.channel === "voice" ? { ...turn, channel: "voice" } : turn),
    history,
  });
  ctx.log.info("agent turn", {
    channel: opts.channel ?? "chat",
    outcome: result.outcome,
    steps: result.steps,
    tools: result.toolCalls.map((t) => (t.ok ? t.name : `${t.name}:${t.error ?? "error"}`)).join(","),
    model: result.model,
    inputTokens: result.usage.inputTokens,
    outputTokens: result.usage.outputTokens,
    cacheReadTokens: result.usage.cacheReadTokens,
  });

  // The handoff tool already switched the conversation; other stop conditions hand it off here.
  if (result.outcome !== "replied" && result.outcome !== "handoff") {
    const reason: HandoffReason = result.outcome === "refused" ? "agent_unsure" : "error";
    await handoff(ctx, businessId, conversationId, reason);
    return { reply: null, handedOff: true };
  }
  return { reply: result.reply, handedOff: result.outcome === "handoff" || scope.conversation.mode === "human" };
}

/**
 * Stored messages → alternating user/assistant turns starting with the client. Consecutive messages from the
 * same side are merged; non-text client messages become a placeholder such as `[image]`.
 */
export function toHistory(messages: MessageDoc[]): LlmMessage[] {
  const out: LlmMessage[] = [];
  for (const m of messages) {
    const role = m.direction === "in" ? "user" : "assistant";
    const text = m.text ?? (m.direction === "in" ? placeholderFor(m.providerType ?? "message") : null);
    if (!text || (m.direction === "out" && m.status === "failed")) continue;
    const last = out.at(-1);
    if (last?.role === role) {
      const block = last.content[0];
      if (block?.type === "text") block.text = `${block.text}\n${text}`;
    } else if (out.length > 0 || role === "user") {
      out.push({ role, content: [{ type: "text", text }] });
    }
  }
  // The turn must end with the client's message.
  while (out.at(-1)?.role === "assistant") out.pop();
  return out;
}
