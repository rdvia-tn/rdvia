import { FieldValue, Timestamp } from "firebase-admin/firestore";
import {
  effectiveSettings,
  finalCallStatus,
  retentionExpiry,
  type CallRecord,
  type CallRejectReason,
  type VoiceCallRecord,
} from "@rdvia/shared";
import type { CallEvent } from "@rdvia/channels";
import type { DomainCtx } from "../deps.js";
import { businessEntitlements } from "../domain/billing.js";
import { loadBusiness } from "../domain/schedule.js";
import { conversationForCall, flagMissedCall, loadClient } from "../messaging/conversations.js";
import { globalPaths, paths, sha256 } from "../paths.js";

export type CallDoc = CallRecord<Timestamp>;
export type VoiceCallDoc = VoiceCallRecord<Timestamp>;

/** Our document id for a WhatsApp call: the provider id contains characters not allowed in ids and is not logged. */
export const callDocId = (providerCallId: string): string => sha256(`whatsapp:${providerCallId}`);

export type CallOutcome = "forwarded" | "rejected" | "ended" | "duplicate" | "ignored";

/**
 * Apply one call webhook event (ADR-0011) for a business already resolved from the phone number id. Each event is
 * applied once per call (`voiceCalls/{id}.events`), so Meta retries are no-ops. `connect`: create the call and its
 * conversation, then forward the SDP offer to the voice worker, or reject the call when voice is off or no worker
 * takes it. `terminate`: record Meta's final status and duration, and tell the worker.
 */
export async function handleCallEvent(
  ctx: DomainCtx,
  businessId: string,
  phoneNumberId: string,
  event: CallEvent,
): Promise<CallOutcome> {
  const id = callDocId(event.providerCallId);
  const g = globalPaths(ctx.db);
  const p = paths(ctx.db, businessId);
  const indexRef = g.voiceCalls.doc(id);
  const index = (await indexRef.get()).data() as VoiceCallDoc | undefined;
  if (index?.events.includes(event.event)) return "duplicate";
  if (index && index.businessId !== businessId) {
    ctx.log.warn("call event for another business ignored", { callId: id });
    return "ignored";
  }

  if (event.event === "terminate") {
    if (!index) return "ignored"; // connect never reached us; nothing to close
    const callRef = p.calls.doc(id);
    const call = (await callRef.get()).data() as CallDoc | undefined;
    const now = Timestamp.fromMillis(ctx.now());
    const batch = ctx.db.batch();
    batch.update(indexRef, { events: FieldValue.arrayUnion("terminate") });
    if (call) {
      batch.update(callRef, {
        status: finalCallStatus(call.status),
        endedAt: call.endedAt ?? Timestamp.fromMillis(event.at),
        durationSec: event.durationSec,
        updatedAt: now,
      });
    }
    await batch.commit();
    // The caller hung up (or Meta timed out) before the worker answered.
    if (call?.status === "ringing") await flagMissedCall(ctx, businessId, index.conversationId);
    if (call && (call.status === "ringing" || call.status === "answered")) {
      await ctx.voiceWorker()?.terminate({ callId: id, providerCallId: event.providerCallId, phoneNumberId });
    }
    ctx.log.info("call ended", { callId: id, status: event.status, durationSec: event.durationSec });
    return "ended";
  }

  // connect
  const business = await loadBusiness(p);
  const { conversationId, conversation } = await conversationForCall(ctx, businessId, {
    fromPhone: event.fromPhone,
    fromUserId: event.fromUserId,
    profileName: event.profileName,
  });
  const client = await loadClient(ctx, businessId, conversation.clientId);
  const voice = effectiveSettings(business.settings).voice;
  const worker = ctx.voiceWorker();
  const recorded = voice.recordCalls && ctx.recordings() !== null;
  const now = Timestamp.fromMillis(ctx.now());
  const expireAt = Timestamp.fromMillis(retentionExpiry(ctx.now()));

  const record: CallDoc = {
    channel: "whatsapp",
    direction: "inbound",
    conversationId,
    clientId: conversation.clientId,
    status: "ringing",
    rejectReason: null,
    endReason: null,
    language: client?.preferredLanguage ?? business.defaultLanguage,
    turns: 0,
    recorded,
    recordingPath: null,
    startedAt: Timestamp.fromMillis(event.at),
    answeredAt: null,
    endedAt: null,
    durationSec: null,
    createdAt: now,
    updatedAt: now,
    expireAt,
  };
  const indexRecord: VoiceCallDoc = {
    businessId,
    phoneNumberId,
    conversationId,
    providerCallId: event.providerCallId,
    events: ["connect"],
    createdAt: now,
    expireAt,
  };
  const batch = ctx.db.batch();
  batch.create(indexRef, indexRecord);
  batch.set(p.calls.doc(id), record);
  try {
    await batch.commit();
  } catch (err) {
    // A concurrent delivery of the same connect created it first.
    if (typeof err === "object" && err !== null && "code" in err && err.code === 6) return "duplicate";
    throw err;
  }

  const call = { callId: id, providerCallId: event.providerCallId, phoneNumberId };
  let reason: CallRejectReason | null = null;
  const plan = businessEntitlements(business, ctx.now());
  if (!business.whatsapp?.phoneNumberId) reason = "not_linked";
  else if (!plan.aiEnabled) reason = "ai_paused";
  else if (!plan.features.voice) reason = "plan_excludes_voice";
  else if (!voice.enabled) reason = "voice_disabled";
  else if (!worker) reason = "no_worker";
  else {
    const outcome = await worker.connect({ ...call, sdpOffer: event.sdpOffer });
    if (outcome !== "accepted") reason = "worker_unavailable";
    if (outcome !== "accepted") ctx.log.error("voice forward failed", { callId: id, outcome });
  }
  if (!reason) {
    ctx.log.info("call forwarded", { callId: id, conversationId, recorded });
    return "forwarded";
  }

  const rejected = await ctx.channel().callAction(phoneNumberId, event.providerCallId, "reject");
  await p.calls.doc(id).update({
    status: "rejected",
    rejectReason: reason,
    endedAt: Timestamp.fromMillis(ctx.now()),
    updatedAt: Timestamp.fromMillis(ctx.now()),
  });
  await flagMissedCall(ctx, businessId, conversationId);
  ctx.log.warn("call rejected", { callId: id, reason, providerAccepted: rejected });
  return "rejected";
}
