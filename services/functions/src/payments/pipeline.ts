import { Timestamp } from "firebase-admin/firestore";
import { retentionExpiry, type PaymentEventRecord, type PaymentRefRecord } from "@rdvia/shared";
import { FLOUCI_SIGNATURE_HEADER, parseFlouciEvent, verifyFlouciSignature } from "@rdvia/payments";
import type { Deps, DomainCtx, PaymentTask } from "../deps.js";
import { applyVerifiedInvoicePayment, type InvoicePaymentOutcome } from "../domain/billing.js";
import { applyVerifiedPayment, paymentRefId, type PaymentOutcome } from "../domain/deposits.js";
import type { Logger } from "../log.js";
import { globalPaths } from "../paths.js";
import { errorMessage, isLastAttempt, RetryableError, writeDeadLetter, type TaskAttempt } from "../tasks.js";

export const PAYMENT_QUEUE = "processPayment";

/** Gateway events are kept this long for idempotency (Firestore TTL on `expireAt`). */
const EVENT_RETENTION_DAYS = 30;

type EventDoc = PaymentEventRecord<Timestamp>;

export interface WebhookRequest {
  method: string;
  rawBody: Buffer;
  headers: Record<string, string | string[] | undefined>;
}

/**
 * Flouci payment webhook (v2). Order matters: check the signature on the raw body first, then parse, then store the
 * event once by its id (a delivery retried by Flouci is acknowledged without being processed again) and hand it to
 * the `processPayment` task. Answers fast, as Flouci asks; a 2xx stops its retries.
 */
export async function handlePaymentWebhook(
  deps: Deps,
  req: WebhookRequest,
  privateKey: string,
  log: Logger,
): Promise<{ status: number; body: string }> {
  if (req.method !== "POST") return { status: 405, body: "Method Not Allowed" };
  const header = req.headers[FLOUCI_SIGNATURE_HEADER];
  const signature = Array.isArray(header) ? header[0] : header;
  if (!verifyFlouciSignature(req.rawBody, signature, privateKey, Math.floor(deps.now() / 1000))) {
    log.warn("payment webhook signature rejected");
    return { status: 401, body: "Unauthorized" };
  }
  let json: unknown;
  try {
    json = JSON.parse(req.rawBody.toString("utf8"));
  } catch {
    return { status: 400, body: "Bad Request" };
  }
  const event = parseFlouciEvent(json);
  if (!event) {
    log.info("payment webhook ignored");
    return { status: 200, body: "OK" };
  }

  const eventId = paymentRefId("flouci-event", event.eventId);
  const ref = globalPaths(deps.db).paymentEvents.doc(eventId);
  const now = Timestamp.fromMillis(deps.now());
  const record: EventDoc = {
    provider: "flouci",
    providerEventId: event.eventId,
    providerPaymentId: event.providerPaymentId,
    announced: event.outcome,
    status: "queued",
    receivedAt: now,
    updatedAt: now,
    expireAt: Timestamp.fromMillis(retentionExpiry(deps.now(), EVENT_RETENTION_DAYS)),
  };
  try {
    await ref.create(record);
  } catch (err) {
    if ((err as { code?: number }).code === 6) {
      log.info("payment webhook duplicate", { eventId });
      return { status: 200, body: "OK" };
    }
    throw err;
  }
  try {
    await deps.enqueuePayment({ eventId });
  } catch (err) {
    // Not queued: forget the event so Flouci's retry is processed.
    await ref.delete();
    log.error("payment event enqueue failed", { eventId, error: errorMessage(err) });
    return { status: 500, body: "Error" };
  }
  log.info("payment event queued", { eventId, announced: event.outcome });
  return { status: 200, body: "OK" };
}

export type PaymentTaskOutcome =
  "skipped" | "unknown_payment" | "pending" | "rejected" | PaymentOutcome | InvoicePaymentOutcome;

/**
 * Task: confirm an announced payment with Verify Payment (the source of truth) and apply it to a deposit or an
 * invoice, as its `paymentRefs` entry says. A payment the gateway
 * still reports as pending after announcing success is retried later; gateway outages are retried; the last
 * attempt writes a dead letter.
 */
export async function processPayment(
  deps: Deps,
  task: PaymentTask,
  attempt: TaskAttempt,
  correlationId: string,
  baseLog: Logger,
): Promise<PaymentTaskOutcome> {
  const g = globalPaths(deps.db);
  const eventRef = g.paymentEvents.doc(task.eventId);
  const event = (await eventRef.get()).data() as EventDoc | undefined;
  if (event?.status !== "queued") return "skipped";
  const done = (status: EventDoc["status"]) => eventRef.update({ status, updatedAt: Timestamp.fromMillis(deps.now()) });

  const ref = (await g.paymentRefs.doc(paymentRefId(event.provider, event.providerPaymentId)).get()).data() as
    PaymentRefRecord<Timestamp> | undefined;
  if (!ref) {
    baseLog.warn("payment event for an unknown payment", { eventId: task.eventId });
    await done("done");
    return "unknown_payment";
  }
  const log = baseLog.with({ businessId: ref.businessId });
  const ctx: DomainCtx = { ...deps, actor: { type: "system" }, correlationId, log };

  try {
    const verified = await deps.payments().verifyPayment(event.providerPaymentId);
    if (!verified.ok) {
      if (verified.retryable) throw new RetryableError(`verify failed: ${verified.code}`);
      log.warn("payment verification refused", { paymentId: ref.paymentId, providerCode: verified.code });
      await done("done");
      return "rejected";
    }
    if (verified.payment.status === "pending") {
      if (event.announced === "succeeded") throw new RetryableError("announced paid, still pending at the gateway");
      await done("done");
      return "pending";
    }
    // Subscription invoices (ADR-0015) and client deposits (ADR-0010) share the webhook and this task.
    const outcome =
      ref.kind === "invoice"
        ? await applyVerifiedInvoicePayment(ctx, ref.businessId, ref.paymentId, verified.payment)
        : await applyVerifiedPayment(ctx, ref.businessId, ref.paymentId, verified.payment);
    await done("done");
    return outcome;
  } catch (err) {
    const error = errorMessage(err);
    log.error("payment task failed", { paymentId: ref.paymentId, attempt: attempt.retryCount, error });
    if (!isLastAttempt(attempt)) throw err;
    await writeDeadLetter(
      ctx,
      PAYMENT_QUEUE,
      { eventId: task.eventId, businessId: ref.businessId, paymentId: ref.paymentId },
      error,
      attempt,
    );
    await done("dead");
    return "skipped";
  }
}
