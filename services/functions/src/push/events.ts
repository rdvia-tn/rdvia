import { Timestamp } from "firebase-admin/firestore";
import {
  PUSH_EVENT_TTL_MS,
  type AppointmentRecord,
  type PushContent,
  type PushData,
  type PushEventRecord,
} from "@rdvia/shared";
import type { Deps } from "../deps.js";
import type { Logger } from "../log.js";
import type { ConversationDoc } from "../messaging/conversations.js";
import { globalPaths, sha256 } from "../paths.js";

/** Firestore's "already exists" (gRPC 6) on `create`. */
const alreadyExists = (err: unknown) => typeof err === "object" && err !== null && "code" in err && err.code === 6;

/**
 * Should this conversation update notify the team? When it starts needing attention, when the reason changes while
 * it still does, and for every new missed call (a second missed call is news even if the first is unanswered).
 */
export function attentionPush(
  before: Pick<ConversationDoc, "needsAttention" | "handoffReason" | "lastMessageAt"> | undefined,
  after: Pick<ConversationDoc, "needsAttention" | "handoffReason" | "lastMessageAt"> | undefined,
): boolean {
  if (!after?.needsAttention) return false;
  if (!before?.needsAttention) return true;
  if (before.handoffReason !== after.handoffReason) return true;
  return after.handoffReason === "missed_call" && !before.lastMessageAt.isEqual(after.lastMessageAt);
}

/**
 * Store a push event once per trigger event (Firestore triggers deliver at least once) and queue it. The task id is
 * the push id, so a repeated trigger neither stores nor sends twice.
 */
export async function queuePush(
  deps: Deps,
  triggerEventId: string,
  businessId: string,
  content: PushContent,
  data: PushData,
  log: Logger,
): Promise<string> {
  const pushId = sha256(`push:${triggerEventId}`);
  const now = deps.now();
  const record: PushEventRecord<Timestamp> = {
    businessId,
    content,
    data,
    status: "queued",
    sentTo: [],
    createdAt: Timestamp.fromMillis(now),
    expireAt: Timestamp.fromMillis(now + PUSH_EVENT_TTL_MS),
  };
  try {
    await globalPaths(deps.db).pushEvents.doc(pushId).create(record);
  } catch (err) {
    if (!alreadyExists(err)) throw err;
    log.info("push event already stored", { pushId });
  }
  await deps.enqueuePush({ pushId });
  log.info("push queued", { pushId, kind: content.kind });
  return pushId;
}

/** Trigger: a conversation was updated. */
export async function onConversationUpdated(
  deps: Deps,
  event: { id: string; businessId: string; conversationId: string },
  before: ConversationDoc | undefined,
  after: ConversationDoc | undefined,
  log: Logger,
): Promise<string | null> {
  if (!after || !attentionPush(before, after)) return null;
  return queuePush(
    deps,
    event.id,
    event.businessId,
    { kind: "attention", reason: after.handoffReason },
    { kind: "attention", businessId: event.businessId, conversationId: event.conversationId },
    log.with({ businessId: event.businessId, conversationId: event.conversationId }),
  );
}

/** Trigger: an appointment was created. Only bookings made by the assistant notify the team. */
export async function onAppointmentCreated(
  deps: Deps,
  event: { id: string; businessId: string; appointmentId: string },
  appointment: AppointmentRecord<Timestamp> | undefined,
  log: Logger,
): Promise<string | null> {
  if (appointment?.createdBy.type !== "ai") return null;
  return queuePush(
    deps,
    event.id,
    event.businessId,
    { kind: "booking", startAt: appointment.startAt.toMillis(), serviceId: appointment.serviceId },
    { kind: "booking", businessId: event.businessId, appointmentId: event.appointmentId },
    log.with({ businessId: event.businessId }),
  );
}
