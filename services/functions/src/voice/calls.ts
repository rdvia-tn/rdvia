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
import type { CallTask, Deps, DomainCtx } from "../deps.js";
import { businessEntitlements } from "../domain/billing.js";
import type { Logger } from "../log.js";
import { errorMessage, isLastAttempt, RetryableError, writeDeadLetter, type TaskAttempt } from "../tasks.js";
import { loadBusiness } from "../domain/schedule.js";
import { conversationForCall, flagMissedCall, loadClient } from "../messaging/conversations.js";
import { globalPaths, paths, sha256 } from "../paths.js";
import type { WorkerCall } from "./worker.js";

export type CallDoc = CallRecord<Timestamp>;
export type VoiceCallDoc = VoiceCallRecord<Timestamp>;

/** Our document id for a WhatsApp call: the provider id contains characters not allowed in ids and is not logged. */
export const callDocId = (providerCallId: string): string => sha256(`whatsapp:${providerCallId}`);

export type CallOutcome = "queued" | "ended" | "duplicate" | "ignored";

/** Cloud Tasks queue (function name) that forwards call events to the voice worker. */
export const CALL_QUEUE = "forwardCall";
/**
 * Meta gives the business 30 to 60 seconds to answer a connect: two quick attempts (backoff in index.ts), so a
 * worker that times out twice (8 s each) still leaves room for dispatch latency and cold starts before the reject.
 */
export const CALL_MAX_ATTEMPTS = 2;

/**
 * Apply one call webhook event (ADR-0011) for a business already resolved from the phone number id. Each event is
 * applied once per call (`voiceCalls/{id}.events`), so Meta retries are no-ops. Only Firestore writes happen here,
 * so the webhook answers fast; the voice worker and the Calls API are reached from the `forwardCall` task.
 * `connect`: create the call and its conversation, then queue the forward. `terminate`: record Meta's final status
 * and duration, and queue the worker's hang-up.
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
    // Queued before the event is recorded: if recording fails, Meta's retry queues it again (a second hang-up is
    // harmless); the other way round, a failed enqueue would be lost.
    if (call && (call.status === "ringing" || call.status === "answered")) {
      await ctx.enqueueCall({ callId: id, event: "terminate" });
    }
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
  try {
    await ctx.enqueueCall({ callId: id, event: "connect", sdpOffer: event.sdpOffer });
  } catch (err) {
    ctx.log.error("call queueing failed", { callId: id, error: errorMessage(err) });
    // Without a task nobody would answer: remove the call so Meta's retry creates and queues it again.
    const undo = ctx.db.batch();
    undo.delete(indexRef);
    undo.delete(p.calls.doc(id));
    // If the undo fails too, Meta's retry sees a duplicate and the call rings until Meta ends it: log it, and keep
    // the original error.
    await undo.commit().catch((undoErr: unknown) => {
      ctx.log.error("call queueing undo failed", { callId: id, error: errorMessage(undoErr) });
    });
    throw err;
  }
  ctx.log.info("call queued", { callId: id, conversationId, recorded });
  return "queued";
}

/**
 * `forwardCall` task: one call event for the voice worker. `connect`: forward the SDP offer to the worker, or reject
 * the call through the Calls API when the subscription is suspended or the plan has no voice (ADR-0015), voice is
 * off, no worker is configured or the worker is full. A failing worker
 * is retried; on the last attempt the call is rejected and a dead letter written, so it is never left ringing.
 * Safe to run more than once: only a call still ringing is forwarded or rejected (the worker accepts a repeated
 * connect for a call it runs). `terminate`: tell the worker to hang up, best effort.
 */
export async function forwardCall(
  deps: Deps,
  task: CallTask,
  attempt: TaskAttempt,
  correlationId: string,
  log: Logger,
): Promise<void> {
  const index = (await globalPaths(deps.db).voiceCalls.doc(task.callId).get()).data() as VoiceCallDoc | undefined;
  if (!index) {
    log.warn("call task for unknown call", { callId: task.callId });
    return;
  }
  const ctx: DomainCtx = {
    ...deps,
    actor: { type: "system" },
    correlationId,
    log: log.with({ businessId: index.businessId }),
  };
  const call: WorkerCall = {
    callId: task.callId,
    providerCallId: index.providerCallId,
    phoneNumberId: index.phoneNumberId,
  };
  if (task.event === "terminate") {
    await ctx.voiceWorker()?.terminate(call);
    return;
  }

  const p = paths(ctx.db, index.businessId);
  const ringing = async () =>
    ((await p.calls.doc(task.callId).get()).data() as CallDoc | undefined)?.status === "ringing";
  try {
    if (!(await ringing())) return; // the caller hung up first, or a previous run rejected it
    const business = await loadBusiness(p);
    const worker = ctx.voiceWorker();
    let reason: CallRejectReason | null = null;
    const plan = businessEntitlements(business, ctx.now());
    if (!business.whatsapp?.phoneNumberId) reason = "not_linked";
    else if (!plan.aiEnabled) reason = "ai_paused";
    else if (!plan.features.voice) reason = "plan_excludes_voice";
    else if (!effectiveSettings(business.settings).voice.enabled) reason = "voice_disabled";
    else if (!worker) reason = "no_worker";
    else {
      const outcome = await worker.connect({ ...call, sdpOffer: task.sdpOffer });
      if (outcome === "failed") throw new RetryableError("voice worker failed");
      if (outcome === "busy") reason = "worker_unavailable";
    }
    if (!reason) {
      ctx.log.info("call forwarded", { callId: task.callId, conversationId: index.conversationId });
      return;
    }
    await rejectCall(ctx, index, call, reason);
  } catch (err) {
    const error = errorMessage(err);
    if (!isLastAttempt(attempt)) {
      ctx.log.warn("voice forward retry", { callId: task.callId, attempt: attempt.retryCount, error });
      throw err;
    }
    ctx.log.error("voice forward failed", { callId: task.callId, attempt: attempt.retryCount, error });
    await writeDeadLetter(ctx, CALL_QUEUE, { callId: task.callId, event: task.event }, error, attempt);
    if (await ringing()) await rejectCall(ctx, index, call, "worker_unavailable");
  }
}

async function rejectCall(ctx: DomainCtx, index: VoiceCallDoc, call: WorkerCall, reason: CallRejectReason) {
  const rejected = await ctx.channel().callAction(call.phoneNumberId, call.providerCallId, "reject");
  const now = Timestamp.fromMillis(ctx.now());
  await paths(ctx.db, index.businessId).calls.doc(call.callId).update({
    status: "rejected",
    rejectReason: reason,
    endedAt: now,
    updatedAt: now,
  });
  await flagMissedCall(ctx, index.businessId, index.conversationId);
  ctx.log.warn("call rejected", { callId: call.callId, reason, providerAccepted: rejected });
}
