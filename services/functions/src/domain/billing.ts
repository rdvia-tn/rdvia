import { Timestamp, type Transaction } from "firebase-admin/firestore";
import {
  COLLECTIONS,
  coveredUntil,
  entitlements,
  INVOICE_CHECKOUT_SECONDS,
  INVOICE_LEAD_DAYS,
  invoiceDue,
  newSubscription,
  nextPeriod,
  PLANS,
  type BillingPaymentMethod,
  type Entitlements,
  type InvoicePaymentMethod,
  type InvoiceRecord,
  type PaymentRefRecord,
  type PlanId,
  type SubscriptionRecord,
  type SubscriptionState,
} from "@rdvia/shared";
import { audit, notifyOperatorsIn } from "../audit.js";
import type { Deps, DomainCtx } from "../deps.js";
import { DomainError } from "../errors.js";
import type { Logger } from "../log.js";
import type { VerifiedPayment } from "@rdvia/payments";
import { globalPaths, paths, type TenantPaths } from "../paths.js";
import { errorMessage } from "../tasks.js";
import { paymentRefId } from "./deposits.js";
import type { BusinessDoc } from "./schedule.js";

export type SubscriptionDoc = SubscriptionRecord<Timestamp>;
export type InvoiceDoc = InvoiceRecord<Timestamp>;

/** Stored subscription → the pure state of `@rdvia/shared` billing. */
export function toState(s: SubscriptionDoc): SubscriptionState {
  return { plan: s.plan, trialEndsAt: s.trialEndsAt.toMillis(), paidThrough: s.paidThrough?.toMillis() ?? null };
}

/** Stored subscription of a new business: the free trial on the default plan (ADR-0015). */
export function initialSubscription(now: number): SubscriptionDoc {
  const s = newSubscription(now);
  return {
    plan: s.plan,
    trialEndsAt: Timestamp.fromMillis(s.trialEndsAt),
    paidThrough: null,
    coveredUntil: Timestamp.fromMillis(coveredUntil(s)),
    openInvoiceId: null,
    invoiceCount: 0,
    updatedAt: Timestamp.fromMillis(now),
  };
}

/**
 * What the business may use now. A business created before billing has no subscription: it is treated as being on
 * the trial that started when it was created, so nothing stops working at deploy time.
 */
export function businessEntitlements(business: BusinessDoc, now: number): Entitlements {
  const state = business.subscription ? toState(business.subscription) : newSubscription(business.createdAt.toMillis());
  return entitlements(state, now);
}

function requireSubscription(business: BusinessDoc | undefined): SubscriptionDoc {
  if (!business) throw new DomainError("not_found", "Business not found");
  if (!business.subscription) throw new DomainError("no_subscription", "This business has no subscription");
  return business.subscription;
}

/** Issue the next invoice inside `tx` when one is due. Returns the new invoice id, or null. */
function issueIfDue(ctx: DomainCtx, p: TenantPaths, tx: Transaction, sub: SubscriptionDoc, now: number): string | null {
  const state = toState(sub);
  if (!invoiceDue(state, now, sub.openInvoiceId !== null)) return null;
  const period = nextPeriod(state, now);
  const ref = p.invoices.doc(ctx.newId());
  const ts = Timestamp.fromMillis(now);
  const invoice: InvoiceDoc = {
    number: sub.invoiceCount + 1,
    plan: sub.plan,
    amountMillimes: PLANS[sub.plan].priceMillimes,
    currency: "TND",
    periodStart: Timestamp.fromMillis(period.start),
    periodEnd: Timestamp.fromMillis(period.end),
    status: "open",
    dueAt: Timestamp.fromMillis(coveredUntil(state)),
    issuedAt: ts,
    paidAt: null,
    payment: null,
    voidedAt: null,
    createdAt: ts,
    updatedAt: ts,
  };
  tx.create(ref, invoice);
  tx.update(p.business, {
    "subscription.openInvoiceId": ref.id,
    "subscription.invoiceCount": sub.invoiceCount + 1,
    "subscription.updatedAt": ts,
  });
  audit(ctx, p, tx, "invoice.issue", { type: "invoice", id: ref.id }, { invoiceNumber: invoice.number });
  return ref.id;
}

/** Issue the invoice of one business if it is due. Idempotent: the open invoice id is checked in the transaction. */
export async function issueInvoiceIfDue(ctx: DomainCtx, businessId: string): Promise<string | null> {
  const p = paths(ctx.db, businessId);
  return ctx.db.runTransaction(async (tx) => {
    const business = (await tx.get(p.business)).data() as BusinessDoc | undefined;
    if (!business?.subscription) return null;
    return issueIfDue(ctx, p, tx, business.subscription, ctx.now());
  });
}

const SWEEP_BATCH = 200;
const DAY_MS = 86_400_000;

/**
 * Sweep part (every 5 minutes): issue the next invoice for businesses whose trial or paid period ends within
 * INVOICE_LEAD_DAYS and that have no open invoice (composite index `subscription.openInvoiceId`,
 * `subscription.coveredUntil`).
 */
export async function issueDueInvoices(deps: Deps, log: Logger, correlationId: string): Promise<number> {
  const snap = await deps.db
    .collection(COLLECTIONS.businesses)
    .where("subscription.openInvoiceId", "==", null)
    .where("subscription.coveredUntil", "<=", Timestamp.fromMillis(deps.now() + INVOICE_LEAD_DAYS * DAY_MS))
    .limit(SWEEP_BATCH)
    .get();
  let issued = 0;
  for (const d of snap.docs) {
    const ctx: DomainCtx = { ...deps, actor: { type: "system" }, correlationId, log: log.with({ businessId: d.id }) };
    try {
      const invoiceId = await issueInvoiceIfDue(ctx, d.id);
      if (invoiceId) {
        issued++;
        ctx.log.info("invoice issued", { invoiceId });
      }
    } catch (err) {
      ctx.log.error("invoice issue failed", { error: errorMessage(err) });
    }
  }
  return issued;
}

/** The owner changes plan: it applies now, and to the open invoice if there is one (a paid period is not prorated). */
export async function selectPlan(ctx: DomainCtx, businessId: string, plan: PlanId): Promise<void> {
  const p = paths(ctx.db, businessId);
  await ctx.db.runTransaction(async (tx) => {
    const sub = requireSubscription((await tx.get(p.business)).data() as BusinessDoc | undefined);
    const open = sub.openInvoiceId ? p.invoices.doc(sub.openInvoiceId) : null;
    const invoice = open ? ((await tx.get(open)).data() as InvoiceDoc | undefined) : undefined;
    const now = Timestamp.fromMillis(ctx.now());
    tx.update(p.business, { "subscription.plan": plan, "subscription.updatedAt": now });
    if (open && invoice?.status === "open") {
      // A checkout opened for the old amount must not be reused: the next one is created for the new amount.
      tx.update(open, { plan, amountMillimes: PLANS[plan].priceMillimes, checkout: null, updatedAt: now });
    }
    audit(ctx, p, tx, "billing.selectPlan", { type: "business", id: businessId });
  });
}

interface InvoicePayment {
  method: InvoicePaymentMethod;
  reference: string | null;
  recordedBy: string | null;
}

/**
 * Mark an open invoice paid inside `tx`. The invoice's period is fixed now (`nextPeriod`): it follows on from what the
 * business had, or starts today once suspended.
 */
function markPaid(
  ctx: DomainCtx,
  p: TenantPaths,
  tx: Transaction,
  business: { name: string; sub: SubscriptionDoc },
  invoice: { id: string; number: number },
  payment: InvoicePayment,
): number {
  const { sub } = business;
  const invoiceId = invoice.id;
  const now = ctx.now();
  const period = nextPeriod(toState(sub), now);
  const ts = Timestamp.fromMillis(now);
  tx.update(p.invoices.doc(invoiceId), {
    status: "paid",
    periodStart: Timestamp.fromMillis(period.start),
    periodEnd: Timestamp.fromMillis(period.end),
    paidAt: ts,
    payment,
    checkout: null,
    updatedAt: ts,
  });
  const updated: SubscriptionDoc = {
    ...sub,
    paidThrough: Timestamp.fromMillis(period.end),
    coveredUntil: Timestamp.fromMillis(Math.max(sub.trialEndsAt.toMillis(), period.end)),
    openInvoiceId: sub.openInvoiceId === invoiceId ? null : sub.openInvoiceId,
    updatedAt: ts,
  };
  tx.update(p.business, { subscription: updated });
  audit(ctx, p, tx, "invoice.paid", { type: "invoice", id: invoiceId }, { invoiceNumber: invoice.number });
  // Rdvia's super admins see money come in, whoever recorded it (ADR-0024).
  notifyOperatorsIn(ctx, tx, {
    action: "invoice.paid",
    actor: payment.recordedBy ? { type: "operator", uid: payment.recordedBy } : { type: "system" },
    target: { type: "business", id: p.business.id },
    business: { id: p.business.id, name: business.name },
  });
  return period.end;
}

/** An operator records a payment received outside Rdvia (bank transfer, cash, cheque). */
export async function recordPayment(
  ctx: DomainCtx,
  businessId: string,
  invoiceId: string,
  payment: { method: BillingPaymentMethod; reference: string | null; recordedBy: string },
): Promise<{ paidThrough: number }> {
  const p = paths(ctx.db, businessId);
  const ref = p.invoices.doc(invoiceId);
  return ctx.db.runTransaction(async (tx) => {
    const [businessSnap, invoiceSnap] = await Promise.all([tx.get(p.business), tx.get(ref)]);
    const businessDoc = businessSnap.data() as BusinessDoc | undefined;
    const sub = requireSubscription(businessDoc);
    const invoice = invoiceSnap.data() as InvoiceDoc | undefined;
    if (!invoice) throw new DomainError("not_found", "Invoice not found");
    if (invoice.status === "paid") throw new DomainError("already_paid", "Invoice already paid");
    if (invoice.status !== "open") throw new DomainError("invalid_transition", "Only open invoices can be paid");
    const paidThrough = markPaid(
      ctx,
      p,
      tx,
      { name: businessDoc?.name ?? "", sub },
      { id: invoiceId, number: invoice.number },
      payment,
    );
    return { paidThrough };
  });
}

/** A checkout still open for at least this long is reused instead of creating another gateway payment. */
const CHECKOUT_REUSE_MIN_MS = 5 * 60_000;

/**
 * Where the owner lands after the gateway's checkout: the billing page of the dashboard, next to the deposit pages
 * (PAYMENT_SUCCESS_URL), so no extra parameter is needed. Resolved relative to that page, so the dashboard's path
 * is kept (`https://host/app/paid` gives `https://host/app/billing`, ADR-0018).
 */
export function billingReturnUrls(paymentSuccessUrl: string): { successUrl: string; failUrl: string } {
  const base = new URL("billing", paymentSuccessUrl);
  return { successUrl: `${base.href}?payment=success`, failUrl: `${base.href}?payment=failed` };
}

/**
 * The owner pays an open invoice online (`billing.payOnline`). Reuses the current checkout while it is open for the
 * same amount; otherwise creates a gateway payment, stores it on the invoice and indexes the gateway id in
 * `paymentRefs` (kind `invoice`) for the webhook. Nothing is marked paid here: only the verified status does that.
 */
export async function startInvoiceCheckout(
  ctx: DomainCtx,
  businessId: string,
  invoiceId: string,
): Promise<{ link: string; expiresAt: number }> {
  const p = paths(ctx.db, businessId);
  const ref = p.invoices.doc(invoiceId);
  const invoice = (await ref.get()).data() as InvoiceDoc | undefined;
  if (!invoice) throw new DomainError("not_found", "Invoice not found");
  if (invoice.status === "paid") throw new DomainError("already_paid", "Invoice already paid");
  if (invoice.status !== "open") throw new DomainError("invalid_transition", "Only open invoices can be paid");

  const current = invoice.checkout;
  if (
    current?.amountMillimes === invoice.amountMillimes &&
    current.expiresAt.toMillis() - ctx.now() >= CHECKOUT_REUSE_MIN_MS
  ) {
    return { link: current.link, expiresAt: current.expiresAt.toMillis() };
  }

  const config = ctx.config();
  if (!config.paymentWebhookUrl || !config.paymentSuccessUrl) {
    ctx.log.error("payments not configured");
    throw new DomainError("payment_unavailable", "Online payment is not configured");
  }
  const created = await ctx.payments().createPayment({
    amountMillimes: invoice.amountMillimes,
    trackingId: invoiceId,
    ...billingReturnUrls(config.paymentSuccessUrl),
    webhookUrl: config.paymentWebhookUrl,
    timeoutSeconds: INVOICE_CHECKOUT_SECONDS,
  });
  if (!created.ok) {
    ctx.log.warn("invoice checkout failed", { invoiceId, providerCode: created.code, retryable: created.retryable });
    throw new DomainError("payment_unavailable", "The payment gateway is unavailable");
  }

  const now = ctx.now();
  const expiresAt = now + INVOICE_CHECKOUT_SECONDS * 1000;
  const provider = ctx.payments().name;
  const paymentRef: PaymentRefRecord<Timestamp> = {
    businessId,
    kind: "invoice",
    paymentId: invoiceId,
    createdAt: Timestamp.fromMillis(now),
  };
  const batch = ctx.db.batch();
  batch.update(ref, {
    checkout: {
      provider,
      providerPaymentId: created.providerPaymentId,
      link: created.link,
      amountMillimes: invoice.amountMillimes,
      expiresAt: Timestamp.fromMillis(expiresAt),
    },
    updatedAt: Timestamp.fromMillis(now),
  });
  batch.set(globalPaths(ctx.db).paymentRefs.doc(paymentRefId(provider, created.providerPaymentId)), paymentRef);
  audit(ctx, p, batch, "invoice.checkout", { type: "invoice", id: invoiceId });
  await batch.commit();
  ctx.log.info("invoice checkout created", { invoiceId });
  return { link: created.link, expiresAt };
}

export type InvoicePaymentOutcome = "paid" | "already_applied" | "failed" | "expired" | "amount_mismatch" | "not_open";

/**
 * Apply an online invoice payment confirmed by the gateway (Verify Payment, never the webhook alone). Paid with the
 * invoice's amount while it is open: the invoice is paid and the subscription extended, as for a recorded payment.
 * Idempotent: a payment already applied is recognised by its gateway id. Money received for an invoice that is no
 * longer open (paid another way, voided) or for another amount is not applied: it is logged for an operator to
 * refund or record.
 */
export async function applyVerifiedInvoicePayment(
  ctx: DomainCtx,
  businessId: string,
  invoiceId: string,
  verified: VerifiedPayment,
): Promise<InvoicePaymentOutcome> {
  const p = paths(ctx.db, businessId);
  const ref = p.invoices.doc(invoiceId);
  if (verified.status === "failed" || verified.status === "expired") {
    // Forget this checkout so the owner's next try opens a new one.
    await ctx.db.runTransaction(async (tx) => {
      const invoice = (await tx.get(ref)).data() as InvoiceDoc | undefined;
      if (invoice?.checkout?.providerPaymentId === verified.providerPaymentId) {
        tx.update(ref, { checkout: null, updatedAt: Timestamp.fromMillis(ctx.now()) });
      }
    });
    ctx.log.info("invoice payment not completed", { invoiceId, outcome: verified.status });
    return verified.status;
  }
  const outcome = await ctx.db.runTransaction(async (tx): Promise<InvoicePaymentOutcome> => {
    const [businessSnap, invoiceSnap] = await Promise.all([tx.get(p.business), tx.get(ref)]);
    const businessDoc = businessSnap.data() as BusinessDoc | undefined;
    const sub = requireSubscription(businessDoc);
    const invoice = invoiceSnap.data() as InvoiceDoc | undefined;
    if (!invoice) throw new Error("invoice record missing");
    if (invoice.payment?.method === "online" && invoice.payment.reference === verified.providerPaymentId) {
      return "already_applied";
    }
    if (invoice.status !== "open") return "not_open";
    if (verified.amountMillimes !== invoice.amountMillimes) return "amount_mismatch";
    markPaid(
      ctx,
      p,
      tx,
      { name: businessDoc?.name ?? "", sub },
      { id: invoiceId, number: invoice.number },
      { method: "online", reference: verified.providerPaymentId, recordedBy: null },
    );
    return "paid";
  });
  if (outcome === "paid") ctx.log.info("invoice paid", { invoiceId, method: "online" });
  // Money was taken but not applied: an operator refunds it in the gateway or records it on another invoice.
  if (outcome === "not_open") ctx.log.error("invoice payment not applied", { invoiceId, reason: "not_open" });
  if (outcome === "amount_mismatch") ctx.log.error("payment amount mismatch", { invoiceId });
  return outcome;
}

/** An operator cancels an open invoice (wrong amount, plan changed by agreement). The sweep issues a new one. */
export async function voidInvoice(ctx: DomainCtx, businessId: string, invoiceId: string): Promise<void> {
  const p = paths(ctx.db, businessId);
  const ref = p.invoices.doc(invoiceId);
  await ctx.db.runTransaction(async (tx) => {
    const [businessSnap, invoiceSnap] = await Promise.all([tx.get(p.business), tx.get(ref)]);
    const sub = requireSubscription(businessSnap.data() as BusinessDoc | undefined);
    const invoice = invoiceSnap.data() as InvoiceDoc | undefined;
    if (!invoice) throw new DomainError("not_found", "Invoice not found");
    if (invoice.status !== "open") throw new DomainError("invalid_transition", "Only open invoices can be voided");
    const ts = Timestamp.fromMillis(ctx.now());
    tx.update(ref, { status: "void", voidedAt: ts, checkout: null, updatedAt: ts });
    if (sub.openInvoiceId === invoiceId) {
      tx.update(p.business, { "subscription.openInvoiceId": null, "subscription.updatedAt": ts });
    }
    audit(ctx, p, tx, "invoice.void", { type: "invoice", id: invoiceId });
  });
}

/**
 * An operator extends the free trial by `days` from the later of its current end and now (pilots, goodwill). An open
 * invoice is left as is: void it if the business should not pay it yet.
 */
export async function extendTrial(ctx: DomainCtx, businessId: string, days: number): Promise<{ trialEndsAt: number }> {
  const p = paths(ctx.db, businessId);
  return ctx.db.runTransaction(async (tx) => {
    const sub = requireSubscription((await tx.get(p.business)).data() as BusinessDoc | undefined);
    const now = ctx.now();
    const trialEndsAt = Math.max(sub.trialEndsAt.toMillis(), now) + days * DAY_MS;
    const covered = Math.max(trialEndsAt, sub.paidThrough?.toMillis() ?? 0);
    const ts = Timestamp.fromMillis(now);
    tx.update(p.business, {
      "subscription.trialEndsAt": Timestamp.fromMillis(trialEndsAt),
      "subscription.coveredUntil": Timestamp.fromMillis(covered),
      "subscription.updatedAt": ts,
    });
    audit(ctx, p, tx, "billing.extendTrial", { type: "business", id: businessId });
    return { trialEndsAt };
  });
}
