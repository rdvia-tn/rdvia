import { Timestamp, type QueryDocumentSnapshot } from "firebase-admin/firestore";
import {
  COLLECTIONS,
  paymentWindowSeconds,
  type AppointmentRecord,
  type ClientRecord,
  type PaymentRecord,
  type PaymentRefRecord,
} from "@rdvia/shared";
import type { VerifiedPayment } from "@rdvia/payments";
import { appointmentDetails, audit } from "../audit.js";
import type { Deps, DomainCtx } from "../deps.js";
import { DomainError } from "../errors.js";
import type { Logger } from "../log.js";
import { localDayTime } from "../messaging/context.js";
import { flag } from "../messaging/conversations.js";
import { ensureConversation, fillNotice, notifyClient, NOTICES } from "../messaging/notify.js";
import { globalPaths, paths, sha256 } from "../paths.js";
import { errorMessage } from "../tasks.js";
import { cancelReminders } from "./reminders.js";
import { loadBusiness } from "./schedule.js";

type AppointmentDoc = AppointmentRecord<Timestamp>;
type PaymentDoc = PaymentRecord<Timestamp>;

/** Index id of a gateway payment (hashed: ids never appear in plain in document paths of other collections). */
export const paymentRefId = (provider: string, providerPaymentId: string): string =>
  sha256(`${provider}:${providerPaymentId}`);

/** A link still open for at least this long is reused instead of creating another payment. */
const REUSE_MIN_MS = 2 * 60_000;

export interface DepositLink {
  paymentId: string;
  link: string;
  amountMillimes: number;
  holdUntil: number;
}

/**
 * Payment link for a held appointment's deposit (agent tool `request_deposit`). Scoped to the client when
 * `ownerClientId` is given. Reuses a pending link that is still open; otherwise creates a gateway payment open for
 * the rest of the hold, records it, and indexes the gateway id for the webhook.
 */
export async function requestDepositLink(
  ctx: DomainCtx,
  businessId: string,
  appointmentId: string,
  ownerClientId?: string | null,
): Promise<DepositLink> {
  const p = paths(ctx.db, businessId);
  const appt = (await p.appointments.doc(appointmentId).get()).data() as AppointmentDoc | undefined;
  if (!appt || (ownerClientId !== undefined && appt.clientId !== ownerClientId)) {
    throw new DomainError("not_found", "Appointment not found");
  }
  const deposit = appt.deposit;
  if (!deposit) throw new DomainError("deposit_not_required", "No deposit for this appointment");
  if (deposit.paidAt || appt.status === "confirmed") throw new DomainError("already_paid", "Deposit already paid");
  if (appt.status !== "pending_deposit") throw new DomainError("deposit_expired", "The hold was released");
  const holdUntil = deposit.holdUntil.toMillis();
  const seconds = paymentWindowSeconds(holdUntil, ctx.now());
  if (seconds === null) throw new DomainError("deposit_expired", "Too little time left on the hold");

  if (deposit.paymentId) {
    const current = (await p.payments.doc(deposit.paymentId).get()).data() as PaymentDoc | undefined;
    if (current?.status === "pending" && current.expiresAt.toMillis() - ctx.now() >= REUSE_MIN_MS) {
      return { paymentId: deposit.paymentId, link: current.link, amountMillimes: current.amountMillimes, holdUntil };
    }
  }

  const config = ctx.config();
  if (!config.paymentWebhookUrl || !config.paymentSuccessUrl || !config.paymentFailUrl) {
    ctx.log.error("payments not configured");
    throw new DomainError("payment_unavailable", "Online payment is not configured");
  }
  const paymentId = ctx.newId();
  const created = await ctx.payments().createPayment({
    amountMillimes: deposit.amountMillimes,
    trackingId: paymentId,
    successUrl: config.paymentSuccessUrl,
    failUrl: config.paymentFailUrl,
    webhookUrl: config.paymentWebhookUrl,
    timeoutSeconds: seconds,
  });
  if (!created.ok) {
    ctx.log.warn("payment link failed", { appointmentId, providerCode: created.code, retryable: created.retryable });
    throw new DomainError("payment_unavailable", "The payment gateway is unavailable");
  }

  const now = Timestamp.fromMillis(ctx.now());
  const record: PaymentDoc = {
    appointmentId,
    clientId: appt.clientId,
    amountMillimes: deposit.amountMillimes,
    provider: ctx.payments().name,
    providerPaymentId: created.providerPaymentId,
    status: "pending",
    method: null,
    link: created.link,
    expiresAt: Timestamp.fromMillis(ctx.now() + seconds * 1000),
    paidAt: null,
    createdAt: now,
    updatedAt: now,
  };
  const ref: PaymentRefRecord<Timestamp> = { businessId, paymentId, createdAt: now };
  const batch = ctx.db.batch();
  batch.create(p.payments.doc(paymentId), record);
  batch.set(globalPaths(ctx.db).paymentRefs.doc(paymentRefId(record.provider, created.providerPaymentId)), ref);
  batch.update(p.appointments.doc(appointmentId), { "deposit.paymentId": paymentId, updatedAt: now });
  audit(ctx, p, batch, "payment.create", { type: "payment", id: paymentId });
  await batch.commit();
  ctx.log.info("payment link created", { appointmentId, paymentId });
  return { paymentId, link: created.link, amountMillimes: deposit.amountMillimes, holdUntil };
}

export type PaymentOutcome = "confirmed" | "paid_late" | "already_applied" | "failed" | "expired" | "amount_mismatch";

/**
 * Apply a payment status confirmed by the gateway (Verify Payment, never the webhook alone). Paid in time: the
 * appointment is confirmed. Paid after the hold was released: `paid_late`, flagged for the team to refund or rebook.
 * Failed or expired: recorded; the hold keeps running until it expires. Idempotent.
 */
export async function applyVerifiedPayment(
  ctx: DomainCtx,
  businessId: string,
  paymentId: string,
  verified: VerifiedPayment,
): Promise<PaymentOutcome> {
  const p = paths(ctx.db, businessId);
  const payRef = p.payments.doc(paymentId);
  const outcome = await ctx.db.runTransaction(async (tx): Promise<PaymentOutcome> => {
    const payment = (await tx.get(payRef)).data() as PaymentDoc | undefined;
    if (!payment) throw new Error("payment record missing");
    const apptRef = p.appointments.doc(payment.appointmentId);
    const appt = (await tx.get(apptRef)).data() as AppointmentDoc | undefined;
    const now = Timestamp.fromMillis(ctx.now());
    if (payment.status !== "pending") return "already_applied";

    if (verified.status === "failed" || verified.status === "expired") {
      tx.update(payRef, { status: verified.status, updatedAt: now });
      return verified.status;
    }
    if (verified.amountMillimes !== payment.amountMillimes) {
      // Never confirm on a different amount; the team looks at it.
      ctx.log.error("payment amount mismatch", { paymentId });
      return "amount_mismatch";
    }
    const inTime = appt?.status === "pending_deposit";
    tx.update(payRef, {
      status: inTime ? "paid" : "paid_late",
      method: verified.method,
      paidAt: now,
      updatedAt: now,
    });
    if (inTime) {
      tx.update(apptRef, { status: "confirmed", "deposit.paidAt": now, updatedAt: now });
      audit(
        ctx,
        p,
        tx,
        "appointment.deposit_paid",
        { type: "appointment", id: payment.appointmentId },
        appointmentDetails(appt),
      );
    } else {
      audit(ctx, p, tx, "payment.paid_late", { type: "payment", id: paymentId });
    }
    return inTime ? "confirmed" : "paid_late";
  });

  if (outcome === "confirmed" || outcome === "paid_late" || outcome === "amount_mismatch") {
    await afterPayment(ctx, businessId, paymentId, outcome);
  }
  ctx.log.info("payment applied", { paymentId, outcome });
  return outcome;
}

/** Tell the client their booking is confirmed (inside the 24-hour window), or flag the conversation for the team. */
async function afterPayment(ctx: DomainCtx, businessId: string, paymentId: string, outcome: PaymentOutcome) {
  const p = paths(ctx.db, businessId);
  const payment = (await p.payments.doc(paymentId).get()).data() as PaymentDoc;
  const [appt, client, business] = await Promise.all([
    p.appointments
      .doc(payment.appointmentId)
      .get()
      .then((s) => s.data() as AppointmentDoc | undefined),
    p.clients
      .doc(payment.clientId)
      .get()
      .then((s) => s.data() as ClientRecord<Timestamp> | undefined),
    loadBusiness(p),
  ]);
  if (!client || !appt) return;
  const target = {
    businessId,
    clientId: payment.clientId,
    phone: client.phone,
    from: business.whatsapp?.phoneNumberId ?? null,
  };
  try {
    if (outcome === "confirmed") {
      const when = localDayTime(appt.startAt.toMillis(), business.timezone, client.preferredLanguage);
      const text = fillNotice(NOTICES.depositPaid[client.preferredLanguage], when);
      await notifyClient(ctx, target, { kind: "text", text }, `paid_${paymentId}`, true);
    } else if (target.from) {
      // The team must refund or rebook: surface it in the inbox.
      const { conversationId } = await ensureConversation(ctx, businessId, client.phone, payment.clientId);
      await flag(ctx, businessId, conversationId, "error");
    }
  } catch (err) {
    ctx.log.warn("payment follow-up failed", { paymentId, error: errorMessage(err) });
  }
}

/** Holds the sweep handles per run. */
const SWEEP_BATCH = 200;

/**
 * Scheduled sweep: release appointments whose deposit was not paid in time. Cancels the appointment (slot locks
 * released), expires its pending payment, cancels its reminders and tells the client inside the 24-hour window.
 */
export async function expireHolds(deps: Deps, log: Logger, correlationId: string): Promise<number> {
  const now = deps.now();
  const snap = await deps.db
    .collectionGroup(COLLECTIONS.appointments)
    .where("status", "==", "pending_deposit")
    .where("deposit.holdUntil", "<=", Timestamp.fromMillis(now))
    .limit(SWEEP_BATCH)
    .get();
  let expired = 0;
  for (const d of snap.docs) {
    const businessId = d.ref.parent.parent?.id;
    if (!businessId) continue;
    const ctx: DomainCtx = { ...deps, actor: { type: "system" }, correlationId, log: log.with({ businessId }) };
    try {
      if (await expireHold(ctx, businessId, d)) expired++;
    } catch (err) {
      ctx.log.error("hold expiry failed", { appointmentId: d.id, error: errorMessage(err) });
    }
  }
  if (expired) log.info("deposit holds expired", { expired });
  return expired;
}

async function expireHold(ctx: DomainCtx, businessId: string, d: QueryDocumentSnapshot): Promise<boolean> {
  const p = paths(ctx.db, businessId);
  const released = await ctx.db.runTransaction(async (tx) => {
    const appt = (await tx.get(d.ref)).data() as AppointmentDoc | undefined;
    if (appt?.status !== "pending_deposit" || !appt.deposit || appt.deposit.holdUntil.toMillis() > ctx.now()) {
      return null;
    }
    const pending = appt.deposit.paymentId ? await tx.get(p.payments.doc(appt.deposit.paymentId)) : null;
    const now = Timestamp.fromMillis(ctx.now());
    for (const id of appt.lockIds) tx.delete(p.slotLocks.doc(id));
    tx.update(d.ref, { status: "cancelled", lockIds: [], updatedAt: now });
    if (pending?.exists && (pending.data() as PaymentDoc).status === "pending") {
      tx.update(pending.ref, { status: "expired", updatedAt: now });
    }
    audit(ctx, p, tx, "appointment.hold_expired", { type: "appointment", id: d.id }, appointmentDetails(appt));
    return appt;
  });
  if (!released) return false;
  await cancelReminders(ctx, businessId, d.id);
  const [client, business] = await Promise.all([
    p.clients
      .doc(released.clientId)
      .get()
      .then((s) => s.data() as ClientRecord<Timestamp> | undefined),
    loadBusiness(p),
  ]);
  if (client) {
    const when = localDayTime(released.startAt.toMillis(), business.timezone, client.preferredLanguage);
    await notifyClient(
      ctx,
      { businessId, clientId: released.clientId, phone: client.phone, from: business.whatsapp?.phoneNumberId ?? null },
      { kind: "text", text: fillNotice(NOTICES.holdExpired[client.preferredLanguage], when) },
      `hold_${d.id}`,
      true,
    ).catch((err: unknown) => {
      ctx.log.warn("hold expiry notice failed", { appointmentId: d.id, error: errorMessage(err) });
    });
  }
  return true;
}
