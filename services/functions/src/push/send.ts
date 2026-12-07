import { FieldValue, Timestamp } from "firebase-admin/firestore";
import {
  PUSH_CHANNEL_ID,
  PUSH_RECEIPT_BATCH,
  PUSH_RECEIPT_DELAY_MS,
  PUSH_TICKET_TTL_MS,
  pushText,
  wantsPush,
  type Language,
  type MemberRecord,
  type PushDeviceRecord,
  type PushEventRecord,
  type PushTextInput,
  type PushTicketRecord,
  type ServiceRecord,
} from "@rdvia/shared";
import type { PushMessage } from "@rdvia/channels";
import type { Deps, DomainCtx, PushTask } from "../deps.js";
import { loadBusiness } from "../domain/schedule.js";
import type { Logger } from "../log.js";
import { localDayTime, nameIn } from "../messaging/context.js";
import { globalPaths, paths } from "../paths.js";
import { errorMessage, isLastAttempt, RetryableError, writeDeadLetter, type TaskAttempt } from "../tasks.js";

export const PUSH_QUEUE = "sendPush";

/** Firestore `in` queries take at most 30 values. */
const IN_LIMIT = 30;

type PushEventDoc = PushEventRecord<Timestamp>;
interface Device {
  id: string;
  record: PushDeviceRecord<Timestamp>;
}

export type PushOutcome = "stale" | "skipped" | "sent" | "dead";

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Devices of the members who want this kind of push. */
async function recipients(deps: Deps, event: PushEventDoc): Promise<Device[]> {
  const members = await paths(deps.db, event.businessId).members.get();
  const uids = members.docs
    .filter((d) => wantsPush((d.data() as MemberRecord<Timestamp>).notifications, event.content.kind))
    .map((d) => d.id);
  const devices: Device[] = [];
  for (const part of chunks(uids, IN_LIMIT)) {
    const snap = await globalPaths(deps.db).pushDevices.where("uid", "in", part).get();
    for (const d of snap.docs) devices.push({ id: d.id, record: d.data() as PushDeviceRecord<Timestamp> });
  }
  return devices;
}

/** Words of the push per language. Booking pushes name the day, time and service in the business's time zone. */
async function textInputs(deps: Deps, event: PushEventDoc): Promise<(lang: Language) => PushTextInput> {
  const content = event.content;
  if (content.kind === "attention") return () => ({ kind: "attention", reason: content.reason });
  const p = paths(deps.db, event.businessId);
  const [business, serviceSnap] = await Promise.all([loadBusiness(p), p.services.doc(content.serviceId).get()]);
  const service = serviceSnap.data() as ServiceRecord<Timestamp> | undefined;
  return (lang) => {
    const when = localDayTime(content.startAt, business.timezone, lang);
    return { kind: "booking", day: when.date, time: when.time, service: service ? nameIn(service.name, lang) : "" };
  };
}

/**
 * The `sendPush` task: one push event to every device of the members who want it, in each device's language.
 * Tickets are stored for the receipt check; a device Expo reports as gone is deleted at once. A retry skips the
 * devices already sent to.
 */
export async function sendPush(
  deps: Deps,
  task: PushTask,
  attempt: TaskAttempt,
  correlationId: string,
  baseLog: Logger,
): Promise<PushOutcome> {
  const ref = globalPaths(deps.db).pushEvents.doc(task.pushId);
  const event = (await ref.get()).data() as PushEventDoc | undefined;
  if (event?.status !== "queued") return "stale";
  const log = baseLog.with({ businessId: event.businessId, pushId: task.pushId });
  const ctx: DomainCtx = { ...deps, actor: { type: "system" }, correlationId, log };

  try {
    const done = new Set(event.sentTo);
    const devices = (await recipients(deps, event)).filter((d) => !done.has(d.id));
    if (devices.length === 0 && done.size === 0) {
      await ref.update({ status: "skipped" });
      log.info("push skipped: no devices");
      return "skipped";
    }
    const input = await textInputs(deps, event);
    const provider = deps.push();
    const g = globalPaths(deps.db);
    for (const batch of chunks(devices, provider.maxBatch)) {
      const messages: PushMessage[] = batch.map((d) => ({
        token: d.record.token,
        ...pushText(d.record.language, input(d.record.language)),
        data: event.data,
        channelId: PUSH_CHANNEL_ID,
      }));
      const result = await provider.send(messages);
      if (!result.ok) {
        if (result.retryable) throw new RetryableError(`push send failed: ${result.code}`);
        throw new Error(`push refused: ${result.code}`);
      }
      const now = deps.now();
      const writes = deps.db.batch();
      const accepted: string[] = [];
      result.tickets.forEach((ticket, i) => {
        const device = batch[i];
        if (!device) return;
        if (ticket.ok) {
          accepted.push(device.id);
          const record: PushTicketRecord<Timestamp> = {
            deviceId: device.id,
            checkAfter: Timestamp.fromMillis(now + PUSH_RECEIPT_DELAY_MS),
            expireAt: Timestamp.fromMillis(now + PUSH_TICKET_TTL_MS),
          };
          writes.set(g.pushTickets.doc(ticket.ticketId), record);
        } else if (ticket.deviceGone) {
          writes.delete(g.pushDevices.doc(device.id));
          log.info("push device gone", { code: ticket.code });
        } else {
          log.warn("push ticket error", { code: ticket.code });
        }
      });
      // Ticket errors are final for that device: mark them done too, so a retry does not resend.
      writes.update(ref, { sentTo: FieldValue.arrayUnion(...batch.map((d) => d.id)) });
      await writes.commit();
      log.info("push batch sent", { devices: batch.length, accepted: accepted.length });
    }
    await ref.update({ status: "sent" });
    return "sent";
  } catch (err) {
    const error = errorMessage(err);
    log.error("push task failed", { attempt: attempt.retryCount, error });
    if (!isLastAttempt(attempt)) throw err;
    await writeDeadLetter(ctx, PUSH_QUEUE, { pushId: task.pushId }, error, attempt);
    await ref.update({ status: "dead" });
    return "dead";
  }
}

/**
 * Sweep: read receipts of tickets older than 15 minutes (Expo's advice). A receipt's word is final: the ticket is
 * deleted, and so is the device when Expo says it is gone. Tickets without a receipt are checked again later until
 * their TTL.
 */
export async function checkPushReceipts(deps: Deps, log: Logger): Promise<{ checked: number; gone: number }> {
  const g = globalPaths(deps.db);
  const due = await g.pushTickets
    .where("checkAfter", "<=", Timestamp.fromMillis(deps.now()))
    .limit(PUSH_RECEIPT_BATCH)
    .get();
  if (due.empty) return { checked: 0, gone: 0 };
  const result = await deps.push().receipts(due.docs.map((d) => d.id));
  if (!result.ok) {
    log.warn("push receipts failed", { code: result.code, retryable: result.retryable });
    return { checked: 0, gone: 0 };
  }
  let gone = 0;
  const writes = deps.db.batch();
  for (const doc of due.docs) {
    const receipt = result.receipts.get(doc.id);
    if (!receipt) {
      // No receipt yet: look again later, so newer tickets are not starved by this one.
      writes.update(doc.ref, { checkAfter: Timestamp.fromMillis(deps.now() + PUSH_RECEIPT_DELAY_MS) });
      continue;
    }
    writes.delete(doc.ref);
    if (receipt.ok) continue;
    if (receipt.deviceGone) {
      gone++;
      writes.delete(g.pushDevices.doc((doc.data() as PushTicketRecord<Timestamp>).deviceId));
    } else {
      log.warn("push receipt error", { code: receipt.code });
    }
  }
  await writes.commit();
  log.info("push receipts checked", { tickets: due.size, receipts: result.receipts.size, gone });
  return { checked: result.receipts.size, gone };
}
