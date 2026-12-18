import type { Timestamp } from "firebase-admin/firestore";
import type { Command, CommandResults, InvoiceView } from "@rdvia/shared";
import type { Ctx } from "../deps.js";
import { DomainError } from "../errors.js";
import {
  extendTrial,
  recordPayment,
  selectPlan,
  startInvoiceCheckout,
  voidInvoice,
  type InvoiceDoc,
} from "../domain/billing.js";
import type { BusinessDoc } from "../domain/schedule.js";
import { paths } from "../paths.js";

type Cmd<T extends Command["type"]> = Extract<Command, { type: T }>;

const isoOf = (t: Timestamp): string => t.toDate().toISOString();

/** Invoices listed for an operator. */
const OPERATOR_INVOICE_LIMIT = 24;

export async function selectPlanCommand(
  ctx: Ctx,
  cmd: Cmd<"billing.selectPlan">,
): Promise<CommandResults["billing.selectPlan"]> {
  await selectPlan(ctx, cmd.businessId, cmd.plan);
  return { ok: true };
}

/** The owner pays an open invoice online: the dashboard sends them to the returned checkout page. */
export async function payOnlineCommand(
  ctx: Ctx,
  cmd: Cmd<"billing.payOnline">,
): Promise<CommandResults["billing.payOnline"]> {
  const { link, expiresAt } = await startInvoiceCheckout(ctx, cmd.businessId, cmd.invoiceId);
  return { link, expiresAt: new Date(expiresAt).toISOString() };
}

/** Operator view of one business's billing: operators are not members, so they read through the API, not rules. */
export async function getBilling(ctx: Ctx, cmd: Cmd<"billing.get">): Promise<CommandResults["billing.get"]> {
  const p = paths(ctx.db, cmd.businessId);
  const [businessSnap, invoices] = await Promise.all([
    p.business.get(),
    p.invoices.orderBy("number", "desc").limit(OPERATOR_INVOICE_LIMIT).get(),
  ]);
  const business = businessSnap.data() as BusinessDoc | undefined;
  if (!business) throw new DomainError("not_found", "Business not found");
  const sub = business.subscription;
  if (!sub) throw new DomainError("no_subscription", "This business has no subscription");
  return {
    business: { name: business.name, ownerUid: business.ownerUid },
    subscription: {
      plan: sub.plan,
      trialEndsAt: isoOf(sub.trialEndsAt),
      paidThrough: sub.paidThrough ? isoOf(sub.paidThrough) : null,
      coveredUntil: isoOf(sub.coveredUntil),
      openInvoiceId: sub.openInvoiceId,
    },
    invoices: invoices.docs.map((d): InvoiceView => {
      const i = d.data() as InvoiceDoc;
      return {
        invoiceId: d.id,
        number: i.number,
        plan: i.plan,
        amountMillimes: i.amountMillimes,
        status: i.status,
        periodStart: isoOf(i.periodStart),
        periodEnd: isoOf(i.periodEnd),
        dueAt: isoOf(i.dueAt),
        issuedAt: isoOf(i.issuedAt),
        paidAt: i.paidAt ? isoOf(i.paidAt) : null,
        payment: i.payment ? { method: i.payment.method, reference: i.payment.reference } : null,
      };
    }),
  };
}

export async function recordPaymentCommand(
  ctx: Ctx,
  cmd: Cmd<"billing.recordPayment">,
): Promise<CommandResults["billing.recordPayment"]> {
  const { paidThrough } = await recordPayment(ctx, cmd.businessId, cmd.invoiceId, {
    method: cmd.method,
    reference: cmd.reference,
    recordedBy: ctx.caller.uid,
  });
  ctx.log.info("invoice paid", { invoiceId: cmd.invoiceId, method: cmd.method });
  return { ok: true, paidThrough: new Date(paidThrough).toISOString() };
}

export async function voidInvoiceCommand(
  ctx: Ctx,
  cmd: Cmd<"billing.voidInvoice">,
): Promise<CommandResults["billing.voidInvoice"]> {
  await voidInvoice(ctx, cmd.businessId, cmd.invoiceId);
  return { ok: true };
}

export async function extendTrialCommand(
  ctx: Ctx,
  cmd: Cmd<"billing.extendTrial">,
): Promise<CommandResults["billing.extendTrial"]> {
  const { trialEndsAt } = await extendTrial(ctx, cmd.businessId, cmd.days);
  return { ok: true, trialEndsAt: new Date(trialEndsAt).toISOString() };
}
