import { Timestamp, type Transaction } from "firebase-admin/firestore";
import {
  COLLECTIONS,
  coveredUntil,
  entitlements,
  INVOICE_LEAD_DAYS,
  invoiceDue,
  newSubscription,
  nextPeriod,
  PLANS,
  type BillingPaymentMethod,
  type Entitlements,
  type InvoiceRecord,
  type PlanId,
  type SubscriptionRecord,
  type SubscriptionState,
} from "@rdvia/shared";
import { audit } from "../audit.js";
import type { Deps, DomainCtx } from "../deps.js";
import { DomainError } from "../errors.js";
import type { Logger } from "../log.js";
import { paths, type TenantPaths } from "../paths.js";
import { errorMessage } from "../tasks.js";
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
  audit(ctx, p, tx, "invoice.issue", { type: "invoice", id: ref.id });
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
      tx.update(open, { plan, amountMillimes: PLANS[plan].priceMillimes, updatedAt: now });
    }
    audit(ctx, p, tx, "billing.selectPlan", { type: "business", id: businessId });
  });
}

/**
 * An operator records a payment received outside Rdvia. The invoice's period is fixed now (`nextPeriod`): it follows
 * on from what the business had, or starts today once suspended. The next invoice is issued straight away when due.
 */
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
    const sub = requireSubscription(businessSnap.data() as BusinessDoc | undefined);
    const invoice = invoiceSnap.data() as InvoiceDoc | undefined;
    if (!invoice) throw new DomainError("not_found", "Invoice not found");
    if (invoice.status === "paid") throw new DomainError("already_paid", "Invoice already paid");
    if (invoice.status !== "open") throw new DomainError("invalid_transition", "Only open invoices can be paid");

    const now = ctx.now();
    const period = nextPeriod(toState(sub), now);
    const ts = Timestamp.fromMillis(now);
    tx.update(ref, {
      status: "paid",
      periodStart: Timestamp.fromMillis(period.start),
      periodEnd: Timestamp.fromMillis(period.end),
      paidAt: ts,
      payment,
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
    audit(ctx, p, tx, "invoice.paid", { type: "invoice", id: invoiceId });
    return { paidThrough: period.end };
  });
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
    tx.update(ref, { status: "void", voidedAt: ts, updatedAt: ts });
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
