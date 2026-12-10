import { Timestamp, type QueryDocumentSnapshot } from "firebase-admin/firestore";
import {
  COLLECTIONS,
  dispatchDecision,
  planReminders,
  REMINDER_DISPATCH_LOOKAHEAD_MS,
  reminderId,
  reminderTimeliness,
  type AppointmentRecord,
  type ClientRecord,
  type ReminderOffset,
  type ReminderRecord,
  type ReminderSkipReason,
  type ServiceRecord,
} from "@rdvia/shared";
import type { Deps, DomainCtx, ReminderTask } from "../deps.js";
import type { Logger } from "../log.js";
import { localDayTime, nameIn } from "../messaging/context.js";
import { notifyClient } from "../messaging/notify.js";
import { paths, sha256 } from "../paths.js";
import { errorMessage, isLastAttempt, RetryableError, writeDeadLetter, type TaskAttempt } from "../tasks.js";
import { loadBusiness } from "./schedule.js";

export const REMINDER_QUEUE = "sendReminder";

/** Reminders the dispatcher handles per run (it runs every few minutes; the rest wait for the next run). */
const DISPATCH_BATCH = 500;

type ReminderDoc = ReminderRecord<Timestamp>;
const OPEN = new Set(["scheduled", "queued"]);

/**
 * (Re)plan an appointment's reminders after a booking or a move: one document per offset with its due time.
 * Offsets that are now too close are cancelled. Idempotent: ids are `{appointmentId}_{offset}`.
 */
export async function scheduleReminders(
  ctx: DomainCtx,
  businessId: string,
  appointmentId: string,
  startAt: number,
  offsets: readonly ReminderOffset[],
): Promise<number> {
  const p = paths(ctx.db, businessId);
  const now = Timestamp.fromMillis(ctx.now());
  const plan = planReminders(startAt, offsets, ctx.now());
  const existing = await p.reminders.where("appointmentId", "==", appointmentId).get();
  const planned = new Set(plan.map((r) => reminderId(appointmentId, r.offsetMin)));
  const batch = ctx.db.batch();
  for (const r of plan) {
    const doc: ReminderDoc = {
      appointmentId,
      offsetMin: r.offsetMin,
      dueAt: Timestamp.fromMillis(r.dueAt),
      status: "scheduled",
      skipReason: null,
      messageId: null,
      attempts: 0,
      createdAt: now,
      updatedAt: now,
    };
    batch.set(p.reminders.doc(reminderId(appointmentId, r.offsetMin)), doc);
  }
  for (const d of existing.docs) {
    if (!planned.has(d.id) && OPEN.has((d.data() as ReminderDoc).status)) {
      batch.update(d.ref, { status: "cancelled", updatedAt: now });
    }
  }
  await batch.commit();
  return plan.length;
}

/** Cancel the open reminders of an appointment (cancelled, completed, no-show, client deleted). */
export async function cancelReminders(ctx: DomainCtx, businessId: string, appointmentId: string): Promise<void> {
  const p = paths(ctx.db, businessId);
  const existing = await p.reminders.where("appointmentId", "==", appointmentId).get();
  const open = existing.docs.filter((d) => OPEN.has((d.data() as ReminderDoc).status));
  if (open.length === 0) return;
  const batch = ctx.db.batch();
  const now = Timestamp.fromMillis(ctx.now());
  for (const d of open) batch.update(d.ref, { status: "cancelled", updatedAt: now });
  await batch.commit();
}

/** Plan reminders without failing the caller: the booking is already committed; a failure is logged. */
export async function scheduleRemindersSafely(
  ctx: DomainCtx,
  businessId: string,
  appointmentId: string,
  startAt: number,
  offsets: readonly ReminderOffset[],
): Promise<void> {
  try {
    await scheduleReminders(ctx, businessId, appointmentId, startAt, offsets);
  } catch (err) {
    ctx.log.error("reminder planning failed", { appointmentId, error: errorMessage(err) });
  }
}

const businessIdOf = (d: QueryDocumentSnapshot): string => {
  const id = d.ref.parent.parent?.id;
  if (!id) throw new Error("reminder outside a business");
  return id;
};

/**
 * Scheduled every few minutes: queue a `sendReminder` task for each reminder due soon (Cloud Tasks cannot schedule
 * more than 30 days ahead, so tasks are created close to the due time), and skip reminders found too late. The
 * status update is conditional on the document being unchanged since the query: a reminder moved in between
 * keeps its new due time, and the task already queued for the old time sees the mismatch and does nothing.
 */
export async function dispatchReminders(deps: Deps, log: Logger): Promise<{ queued: number; late: number }> {
  const now = deps.now();
  const snap = await deps.db
    .collectionGroup(COLLECTIONS.reminders)
    .where("status", "==", "scheduled")
    .where("dueAt", "<=", Timestamp.fromMillis(now + REMINDER_DISPATCH_LOOKAHEAD_MS))
    .orderBy("dueAt")
    .limit(DISPATCH_BATCH)
    .get();
  let queued = 0;
  let late = 0;
  for (const d of snap.docs) {
    const r = d.data() as ReminderDoc;
    const dueAt = r.dueAt.toMillis();
    const businessId = businessIdOf(d);
    const decision = dispatchDecision(dueAt, now);
    try {
      if (decision === "late") {
        await d.ref.update(
          { status: "skipped", skipReason: "late", updatedAt: Timestamp.fromMillis(now) },
          { lastUpdateTime: d.updateTime },
        );
        late++;
        // One line per missed reminder: the delivery SLO counts it as bad (infra/terraform/metrics.tf).
        log.warn("reminder missed", { businessId, reminderId: d.id, lateMs: now - dueAt });
      } else if (decision === "queue") {
        await deps.enqueueReminder(
          { businessId, reminderId: d.id, dueAt },
          Math.max(dueAt, now),
          sha256(`reminder/${businessId}/${d.id}/${String(dueAt)}`),
        );
        await d.ref.update(
          { status: "queued", updatedAt: Timestamp.fromMillis(now) },
          { lastUpdateTime: d.updateTime },
        );
        queued++;
      }
    } catch (err) {
      log.warn("reminder dispatch skipped", { businessId, reminderId: d.id, error: errorMessage(err) });
    }
  }
  if (queued || late) log.info("reminders dispatched", { queued, late });
  return { queued, late };
}

export type ReminderOutcome = "stale" | "sent" | "already_sent" | "failed" | `skipped:${ReminderSkipReason}`;

/**
 * Task: send one reminder as an approved WhatsApp template, if it still applies: the appointment is confirmed,
 * has not moved, the client opted in to WhatsApp messages and has a phone number, and the business has a linked
 * number. Idempotent: the outbound message id is derived from the reminder and its due time.
 */
export async function sendReminder(
  deps: Deps,
  task: ReminderTask,
  attempt: TaskAttempt,
  correlationId: string,
  baseLog: Logger,
): Promise<ReminderOutcome> {
  const log = baseLog.with({ businessId: task.businessId });
  const ctx: DomainCtx = { ...deps, actor: { type: "system" }, correlationId, log };
  const p = paths(deps.db, task.businessId);
  const ref = p.reminders.doc(task.reminderId);
  const reminder = (await ref.get()).data() as ReminderDoc | undefined;
  if (reminder?.status !== "queued" || reminder.dueAt.toMillis() !== task.dueAt) return "stale";

  const finish = async (fields: Partial<ReminderDoc>) => {
    await ref.update({ ...fields, attempts: reminder.attempts + 1, updatedAt: Timestamp.fromMillis(deps.now()) });
  };
  const skip = async (reason: ReminderSkipReason): Promise<ReminderOutcome> => {
    await finish({ status: "skipped", skipReason: reason });
    log.info("reminder skipped", { reminderId: task.reminderId, reason });
    return `skipped:${reason}`;
  };

  try {
    const appt = (await p.appointments.doc(reminder.appointmentId).get()).data() as
      AppointmentRecord<Timestamp> | undefined;
    if (appt?.status !== "confirmed") return await skip("not_confirmed");
    const start = appt.startAt.toMillis();
    if (start - reminder.offsetMin * 60_000 !== task.dueAt) return await skip("moved");
    const [business, clientSnap, serviceSnap] = await Promise.all([
      loadBusiness(p),
      p.clients.doc(appt.clientId).get(),
      p.services.doc(appt.serviceId).get(),
    ]);
    const client = clientSnap.data() as ClientRecord<Timestamp> | undefined;
    if (!client?.phone) return await skip("no_phone");
    if (!client.consent.whatsapp.granted) return await skip("no_consent");
    const template = deps.config().reminderTemplate;
    if (!template || !business.whatsapp?.phoneNumberId) return await skip("not_linked");

    const lang = client.preferredLanguage;
    const service = serviceSnap.data() as ServiceRecord<Timestamp> | undefined;
    const when = localDayTime(start, business.timezone, lang);
    const out = await notifyClient(
      ctx,
      {
        businessId: task.businessId,
        clientId: appt.clientId,
        phone: client.phone,
        from: business.whatsapp.phoneNumberId,
      },
      {
        kind: "template",
        name: template,
        language: lang,
        // {{1}} client name, {{2}} business, {{3}} service, {{4}} day, {{5}} time (see infra/README.md).
        params: [client.name, business.name, service ? nameIn(service.name, lang) : "", when.date, when.time],
      },
      `rem_${task.reminderId}_${String(task.dueAt)}`,
      isLastAttempt(attempt),
    );
    if (out.status === "sent" || out.status === "already_sent") {
      await finish({ status: "sent", messageId: out.messageId });
      const sentAt = deps.now();
      log.info("reminder sent", {
        reminderId: task.reminderId,
        conversationId: out.conversationId,
        lateMs: Math.max(0, sentAt - task.dueAt),
        // Read by the delivery SLO: a late send spends error budget (metrics.tf, reminders_on_time).
        timeliness: reminderTimeliness(task.dueAt, sentAt),
      });
      return out.status;
    }
    if (out.status === "not_linked") return await skip("not_linked");
    if (out.status !== "failed") throw new Error("template refused by canSend");
    if (out.result.retryable && !isLastAttempt(attempt)) throw new RetryableError(`send failed: ${out.result.code}`);
    await finish({ status: "failed" });
    log.warn("reminder failed", { reminderId: task.reminderId, providerCode: out.result.code });
    return "failed";
  } catch (err) {
    const error = errorMessage(err);
    log.error("reminder task failed", { reminderId: task.reminderId, attempt: attempt.retryCount, error });
    if (!isLastAttempt(attempt)) throw err;
    await writeDeadLetter(
      ctx,
      REMINDER_QUEUE,
      { businessId: task.businessId, reminderId: task.reminderId },
      error,
      attempt,
    );
    await finish({ status: "failed" });
    return "failed";
  }
}
