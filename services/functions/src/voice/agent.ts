import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { DateTime } from "luxon";
import { z } from "zod";
import {
  CALL_END_REASONS,
  idSchema,
  MAX_CALL_SECONDS,
  MAX_CALL_TURNS,
  MAX_UTTERANCE_LENGTH,
  recordingPath,
  serviceWindow,
  VOICE_HANDOFF_LINE,
  VOICE_LANGUAGES,
  voiceGreeting,
  type Language,
} from "@rdvia/shared";
import type { AgentToolHandlers } from "@rdvia/agent";
import type { Deps, DomainCtx } from "../deps.js";
import { loadBusiness } from "../domain/schedule.js";
import type { Logger } from "../log.js";
import type { ToolScope } from "../messaging/agentTools.js";
import {
  flag,
  flagMissedCall,
  handoff,
  loadClient,
  loadConversation,
  storeVoiceTurn,
} from "../messaging/conversations.js";
import { runAgent } from "../messaging/inbound.js";
import { deliver, recordOutbound } from "../messaging/outbound.js";
import { globalPaths, paths, sha256 } from "../paths.js";
import {
  VOICE_SIGNATURE_HEADER,
  VOICE_SIGNATURE_TOLERANCE_S,
  verifyVoiceRequest,
  voiceSignatureNonce,
} from "./auth.js";
import type { CallDoc, VoiceCallDoc } from "./calls.js";

/** Logical path covered by the signature (the function URL itself differs per project and emulator). */
export const VOICE_AGENT_PATH = "/voiceAgent";

const requestSchema = z.discriminatedUnion("action", [
  /** The worker is answering the call: call settings, first words. */
  z.object({ action: z.literal("session"), callId: idSchema }).strict(),
  /** Meta confirmed the worker's accept: the caller is connected. */
  z.object({ action: z.literal("answered"), callId: idSchema }).strict(),
  /** One caller utterance (final STT text); `seq` numbers the turns from 1 and makes retries idempotent. */
  z
    .object({
      action: z.literal("turn"),
      callId: idSchema,
      seq: z.int().min(1).max(1000),
      text: z.string().trim().min(1).max(MAX_UTTERANCE_LENGTH),
    })
    .strict(),
  /** The worker hung up or the connection closed. */
  z
    .object({
      action: z.literal("end"),
      callId: idSchema,
      reason: z.enum(CALL_END_REASONS),
      recordingUploaded: z.boolean(),
    })
    .strict(),
]);
type VoiceRequest = z.infer<typeof requestSchema>;

export interface SessionResponse {
  language: Language;
  sttLanguage: string;
  ttsLanguage: string;
  ttsVoice: string;
  greeting: string;
  /** Said before hanging up when the call goes to the team. */
  handoffLine: string;
  /** The conversation is with the team: say `handoffLine` and hang up instead of answering. */
  handoff: boolean;
  /** Storage object to upload the recording to, or null when the call is not recorded. */
  recordingPath: string | null;
  maxDurationSec: number;
}

export interface TurnResponse {
  reply: string;
  /** Hang up after speaking the reply (handed off, or too many turns). */
  end: boolean;
}

export interface VoiceHttpRequest {
  method: string;
  rawBody: Uint8Array | undefined;
  headers: Record<string, string | string[] | undefined>;
}

export interface VoiceHttpResponse {
  status: number;
  body: unknown;
}

const json = (status: number, body: unknown): VoiceHttpResponse => ({ status, body });

/** Keep a used signature until its timestamp can no longer pass verification (± tolerance around now). */
const NONCE_RETENTION_MS = 2 * VOICE_SIGNATURE_TOLERANCE_S * 1000;

/**
 * Internal endpoint for the voice worker (ADR-0011): verify the HMAC signature on the raw body, then resolve the
 * business from the call id stored by the webhook. The worker never chooses a business, and the model never
 * writes to the database: turns run the same agent and tools as chat.
 */
export async function handleVoiceAgent(
  deps: Deps,
  req: VoiceHttpRequest,
  secret: string,
  log: Logger,
  correlationId: string,
): Promise<VoiceHttpResponse> {
  if (req.method !== "POST") return json(405, { error: "method_not_allowed" });
  const header = req.headers[VOICE_SIGNATURE_HEADER];
  const signature = Array.isArray(header) ? header[0] : header;
  if (signature === undefined || !verifyVoiceRequest(secret, VOICE_AGENT_PATH, req.rawBody, signature, deps.now())) {
    log.warn("voice request signature rejected", { hasSignature: signature !== undefined });
    return json(401, { error: "invalid_signature" });
  }
  // A valid signature works once: a captured request can't be replayed inside the timestamp window.
  try {
    await globalPaths(deps.db)
      .voiceNonces.doc(sha256(voiceSignatureNonce(signature)))
      .create({ expireAt: Timestamp.fromMillis(deps.now() + NONCE_RETENTION_MS) });
  } catch (err) {
    if ((err as { code?: number }).code === 6) {
      log.warn("voice request replay rejected");
      return json(401, { error: "replayed" });
    }
    throw err;
  }
  let parsed: VoiceRequest;
  try {
    const r = requestSchema.safeParse(JSON.parse(Buffer.from(req.rawBody ?? new Uint8Array()).toString("utf8")));
    if (!r.success) return json(400, { error: "invalid_request" });
    parsed = r.data;
  } catch {
    return json(400, { error: "invalid_json" });
  }

  const g = globalPaths(deps.db);
  const index = (await g.voiceCalls.doc(parsed.callId).get()).data() as VoiceCallDoc | undefined;
  if (!index) return json(404, { error: "unknown_call" });
  const scoped = log.with({ businessId: index.businessId, conversationId: index.conversationId });
  const ctx: DomainCtx = { ...deps, actor: { type: "ai" }, correlationId, log: scoped.with({ callId: parsed.callId }) };
  const callRef = paths(deps.db, index.businessId).calls.doc(parsed.callId);
  const call = (await callRef.get()).data() as CallDoc | undefined;
  if (!call) return json(404, { error: "unknown_call" });

  switch (parsed.action) {
    case "session":
      return session(ctx, index, call, parsed.callId);
    case "answered":
      return answered(ctx, index, call, parsed.callId);
    case "turn":
      return turn(ctx, index, call, parsed);
    case "end":
      return end(ctx, index, call, parsed);
  }
}

async function session(ctx: DomainCtx, index: VoiceCallDoc, call: CallDoc, callId: string) {
  if (call.status !== "ringing" && call.status !== "answered") return json(409, { error: "call_not_active" });
  const p = paths(ctx.db, index.businessId);
  const [business, conv] = await Promise.all([
    loadBusiness(p),
    loadConversation(ctx, index.businessId, index.conversationId),
  ]);
  const lang = call.language;
  const speech = VOICE_LANGUAGES[lang];
  const body: SessionResponse = {
    language: lang,
    sttLanguage: speech.stt,
    ttsLanguage: speech.tts,
    ttsVoice: speech.voice,
    greeting: voiceGreeting(lang, business.name, call.recorded),
    handoffLine: VOICE_HANDOFF_LINE[lang],
    handoff: conv.mode === "human",
    recordingPath: call.recorded ? recordingPath(index.businessId, callId) : null,
    maxDurationSec: MAX_CALL_SECONDS,
  };
  return json(200, body);
}

async function answered(ctx: DomainCtx, index: VoiceCallDoc, call: CallDoc, callId: string) {
  if (call.status === "answered") return json(200, { ok: true });
  if (call.status !== "ringing") return json(409, { error: "call_not_active" });
  const now = Timestamp.fromMillis(ctx.now());
  await paths(ctx.db, index.businessId)
    .calls.doc(callId)
    .update({ status: "answered", answeredAt: now, updatedAt: now });
  ctx.log.info("call answered", { language: call.language, recorded: call.recorded });
  return json(200, { ok: true });
}

/** A stored utterance without a reply after this long belongs to a request that died: answer it again. */
const TURN_STALE_MS = 45_000;

/**
 * Message ids of a turn: the caller's words, a payment link sent during the turn, then the assistant's reply. The
 * suffixes sort in that order, so the thread stays in order when timestamps tie (Firestore breaks ties by id).
 */
const turnIds = (callId: string, seq: number) => {
  const base = `v${callId.slice(0, 24)}_${String(seq).padStart(4, "0")}`;
  return { said: `${base}a`, link: `${base}b`, reply: `${base}c` };
};

async function turn(
  ctx: DomainCtx,
  index: VoiceCallDoc,
  call: CallDoc,
  req: Extract<VoiceRequest, { action: "turn" }>,
) {
  if (call.status !== "answered") return json(409, { error: "call_not_active" });
  const { businessId, conversationId } = index;
  const p = paths(ctx.db, businessId);
  const ids = turnIds(req.callId, req.seq);

  const [existing, business, conv] = await Promise.all([
    p.messages(conversationId).doc(ids.reply).get(),
    loadBusiness(p),
    loadConversation(ctx, businessId, conversationId),
  ]);
  const previous = existing.data() as { text: string } | undefined;
  // Retry of an answered turn: same reply, the model does not run again.
  if (previous) return json(200, { reply: previous.text, end: conv.mode === "human" } satisfies TurnResponse);

  const stored = await storeVoiceTurn(ctx, businessId, conversationId, ids.said, {
    direction: "in",
    text: req.text,
    callId: req.callId,
  });
  if (!stored) {
    // Another request is answering this turn (worker retry): let the worker ask again, unless that request died.
    const said = await p.messages(conversationId).doc(ids.said).get();
    const at = (said.get("createdAt") as Timestamp | undefined)?.toMillis() ?? 0;
    if (ctx.now() - at < TURN_STALE_MS) return json(409, { error: "turn_in_progress" });
  }

  const lang = call.language;
  let reply: string;
  let endCall = false;
  if (conv.mode === "human") {
    reply = VOICE_HANDOFF_LINE[lang];
    endCall = true;
  } else if (req.seq > MAX_CALL_TURNS) {
    await handoff(ctx, businessId, conversationId, "agent_unsure");
    reply = VOICE_HANDOFF_LINE[lang];
    endCall = true;
  } else {
    const client = await loadClient(ctx, businessId, conv.clientId);
    const result = await runAgent(ctx, business, businessId, conversationId, conv, client, {
      channel: "voice",
      wrapTools: (handlers, scope) => voiceTools(ctx, handlers, scope, lang, ids.link),
    });
    reply = result.reply ?? VOICE_HANDOFF_LINE[lang];
    endCall = result.handedOff;
  }

  await storeVoiceTurn(ctx, businessId, conversationId, ids.reply, {
    direction: "out",
    text: reply,
    callId: req.callId,
  });
  await p.calls.doc(req.callId).update({
    turns: FieldValue.increment(1),
    updatedAt: Timestamp.fromMillis(ctx.now()),
  });
  ctx.log.info("voice turn", { seq: req.seq, end: endCall });
  return json(200, { reply, end: endCall } satisfies TurnResponse);
}

async function end(ctx: DomainCtx, index: VoiceCallDoc, call: CallDoc, req: Extract<VoiceRequest, { action: "end" }>) {
  const now = Timestamp.fromMillis(ctx.now());
  const uploaded = call.recorded && req.recordingUploaded;
  await paths(ctx.db, index.businessId)
    .calls.doc(req.callId)
    .update({
      endReason: req.reason,
      endedAt: call.endedAt ?? now,
      ...(uploaded ? { recordingPath: recordingPath(index.businessId, req.callId) } : {}),
      // Never answered, and Meta's terminate has not set the final status yet: the caller hung up first (missed),
      // or the worker failed to answer and rejected the call.
      ...(call.status === "ringing"
        ? req.reason === "error"
          ? { status: "rejected", rejectReason: "worker_unavailable" }
          : { status: "missed" }
        : {}),
      updatedAt: now,
    });
  if (call.status === "ringing") await flagMissedCall(ctx, index.businessId, index.conversationId);
  else if (req.reason === "error") await flag(ctx, index.businessId, index.conversationId, "error");
  ctx.log.info("call closed by worker", { reason: req.reason, recorded: uploaded, turns: call.turns });
  return json(200, { ok: true });
}

const LINK_MESSAGE: Record<Language, (amount: string, link: string, until: string) => string> = {
  fr: (a, l, u) => `Voici le lien pour payer l'acompte de ${a} : ${l}\nLe créneau est réservé jusqu'à ${u}.`,
  ar: (a, l, u) => `هذا رابط خلاص العربون (${a}): ${l}\nالموعد محجوز حتى ${u}.`,
  en: (a, l, u) => `Here is the link to pay the ${a} deposit: ${l}\nThe slot is held until ${u}.`,
};

/**
 * Tool handlers for a call: the same as chat, except that a payment link is never read aloud. It is sent as a
 * WhatsApp message when the customer service window is open; otherwise the conversation is flagged for the team.
 */
function voiceTools(
  ctx: DomainCtx,
  handlers: AgentToolHandlers,
  scope: ToolScope,
  lang: Language,
  linkMessageId: string,
): AgentToolHandlers {
  return {
    ...handlers,
    request_deposit: async (input) => {
      const result = await handlers.request_deposit(input);
      if (!result.ok) return result;
      const data = result.data as { amount: string; payment_link: string; hold_until: string };
      const sent = await sendLink(ctx, scope, lang, linkMessageId, data);
      if (!sent) await flag(ctx, scope.businessId, scope.conversationId, "payment_link_not_sent");
      return { ok: true, data: { amount: data.amount, hold_until: data.hold_until, link_sent: sent } };
    },
  };
}

async function sendLink(
  ctx: DomainCtx,
  scope: ToolScope,
  lang: Language,
  messageId: string,
  data: { amount: string; payment_link: string; hold_until: string },
): Promise<boolean> {
  const conv = scope.conversation;
  const from = scope.business.whatsapp?.phoneNumberId;
  const window = serviceWindow(conv.lastInboundAt?.toMillis() ?? null, ctx.now());
  if (!from || !conv.clientPhone || !window.open) return false;
  const until = DateTime.fromISO(data.hold_until, { setZone: true }).toFormat("HH:mm");
  const content = { kind: "text" as const, text: LINK_MESSAGE[lang](data.amount, data.payment_link, until) };
  const target = { businessId: scope.businessId, conversationId: scope.conversationId, messageId };
  try {
    await recordOutbound(ctx, scope.businessId, scope.conversationId, messageId, { type: "ai" }, content);
  } catch {
    return false; // already sent for this turn (retry)
  }
  const result = await deliver(ctx, target, { from, to: conv.clientPhone, content }, true);
  return result.ok;
}
