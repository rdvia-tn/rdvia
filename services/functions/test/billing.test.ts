// Billing (ADR-0015): trial, plan choice, invoices issued by the sweep, payments recorded by operators, plan limits.
import { randomUUID } from "node:crypto";
import { Timestamp } from "firebase-admin/firestore";
import { beforeEach, describe, expect, it } from "vitest";
import {
  addMonths,
  GRACE_DAYS,
  INVOICE_LEAD_DAYS,
  PLANS,
  TRIAL_DAYS,
  type InvoiceRecord,
  type SubscriptionRecord,
} from "@rdvia/shared";
import type { Caller, DomainCtx } from "../src/deps.js";
import { issueDueInvoices } from "../src/domain/billing.js";
import { book } from "../src/domain/booking.js";
import { at, call, db, expectError, makeDeps, newUser, NOW, setupBusiness, silent } from "./helpers.js";

const DAY = 86_400_000;
const d = makeDeps();

type Sub = SubscriptionRecord<Timestamp>;
type Inv = InvoiceRecord<Timestamp>;

beforeEach(() => {
  d.setNow(NOW);
});

const subscription = async (businessId: string) =>
  (await db.doc(`businesses/${businessId}`).get()).get("subscription") as Sub;

const invoices = async (businessId: string) =>
  (await db.collection(`businesses/${businessId}/invoices`).orderBy("number").get()).docs.map((x) => ({
    id: x.id,
    ...(x.data() as Inv),
  }));

/** Run the sweep part at `ms` until this business has been handled (other tests' businesses may be due too). */
async function sweepAt(ms: number) {
  d.setNow(ms);
  await issueDueInvoices(d, silent, randomUUID());
}

async function operator(): Promise<Caller> {
  const admin = await newUser();
  await db.doc(`platformAdmins/${admin.uid}`).set({ email: admin.email, createdAt: Timestamp.now() });
  return admin;
}

/** Overwrite the dates of a subscription (to put a business in a given state without moving every clock). */
async function setDates(businessId: string, trialEndsAt: number, paidThrough: number | null, plan?: string) {
  await db.doc(`businesses/${businessId}`).update({
    "subscription.trialEndsAt": Timestamp.fromMillis(trialEndsAt),
    "subscription.paidThrough": paidThrough === null ? null : Timestamp.fromMillis(paidThrough),
    "subscription.coveredUntil": Timestamp.fromMillis(Math.max(trialEndsAt, paidThrough ?? 0)),
    ...(plan ? { "subscription.plan": plan } : {}),
  });
}

describe("subscription", () => {
  it("starts every new business on a free trial of the default plan", async () => {
    const s = await setupBusiness();
    const sub = await subscription(s.businessId);
    expect(sub).toMatchObject({ plan: "pro", paidThrough: null, openInvoiceId: null, invoiceCount: 0 });
    expect(sub.trialEndsAt.toMillis()).toBe(NOW + TRIAL_DAYS * DAY);
    expect(sub.coveredUntil.toMillis()).toBe(sub.trialEndsAt.toMillis());
  });

  it("lets the owner, not staff, choose the plan", async () => {
    const s = await setupBusiness();
    const staff = await newUser();
    await db
      .doc(`businesses/${s.businessId}/members/${staff.uid}`)
      .set({ role: "staff", email: null, createdAt: Timestamp.now() });
    await expectError(
      call(staff, { type: "billing.selectPlan", businessId: s.businessId, plan: "starter" }, d),
      "permission-denied",
    );
    expect(await call(s.owner, { type: "billing.selectPlan", businessId: s.businessId, plan: "starter" }, d)).toEqual({
      ok: true,
    });
    expect((await subscription(s.businessId)).plan).toBe("starter");
  });
});

describe("operator commands", () => {
  it("are refused to members, owners included, and to signed-out callers", async () => {
    const s = await setupBusiness();
    for (const c of [s.owner, await newUser()]) {
      await expectError(call(c, { type: "billing.get", businessId: s.businessId }, d), "permission-denied");
      await expectError(
        call(c, { type: "billing.extendTrial", businessId: s.businessId, days: 30 }, d),
        "permission-denied",
      );
    }
    await expectError(call(null, { type: "billing.get", businessId: s.businessId }, d), "unauthenticated");
  });

  it("let an operator read a business's billing and extend its trial", async () => {
    const s = await setupBusiness();
    const admin = await operator();
    const view = await call<{ business: { name: string }; subscription: { plan: string }; invoices: unknown[] }>(
      admin,
      { type: "billing.get", businessId: s.businessId },
      d,
    );
    expect(view).toMatchObject({
      business: { name: "Cabinet El Menzah" },
      subscription: { plan: "pro" },
      invoices: [],
    });

    const res = await call<{ trialEndsAt: string }>(
      admin,
      { type: "billing.extendTrial", businessId: s.businessId, days: 30 },
      d,
    );
    expect(res.trialEndsAt).toBe(new Date(NOW + (TRIAL_DAYS + 30) * DAY).toISOString());
    const sub = await subscription(s.businessId);
    expect(sub.coveredUntil.toMillis()).toBe(NOW + (TRIAL_DAYS + 30) * DAY);
    const audit = await db
      .collection(`businesses/${s.businessId}/auditLog`)
      .where("action", "==", "billing.extendTrial")
      .get();
    expect(audit.docs[0]?.get("actor")).toEqual({ type: "operator", uid: admin.uid });
  });
});

describe("invoices", () => {
  it("are issued once, INVOICE_LEAD_DAYS before the trial ends, at the plan's price", async () => {
    const s = await setupBusiness();
    const trialEnd = NOW + TRIAL_DAYS * DAY;
    await sweepAt(trialEnd - INVOICE_LEAD_DAYS * DAY - 60_000);
    expect(await invoices(s.businessId)).toHaveLength(0);

    await sweepAt(trialEnd - INVOICE_LEAD_DAYS * DAY);
    await sweepAt(trialEnd - INVOICE_LEAD_DAYS * DAY + 60_000);
    const list = await invoices(s.businessId);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ number: 1, plan: "pro", amountMillimes: PLANS.pro.priceMillimes, status: "open" });
    expect(list[0]?.periodStart.toMillis()).toBe(trialEnd);
    expect(list[0]?.dueAt.toMillis()).toBe(trialEnd);
    expect((await subscription(s.businessId)).openInvoiceId).toBe(list[0]?.id);

    // Changing plan reprices the open invoice.
    await call(s.owner, { type: "billing.selectPlan", businessId: s.businessId, plan: "business" }, d);
    expect((await invoices(s.businessId))[0]).toMatchObject({
      plan: "business",
      amountMillimes: PLANS.business.priceMillimes,
    });
  });

  it("are paid by an operator: the paid period follows the trial and the next invoice comes a month later", async () => {
    const s = await setupBusiness();
    const admin = await operator();
    const trialEnd = NOW + TRIAL_DAYS * DAY;
    await sweepAt(trialEnd - 5 * DAY);
    const [first] = await invoices(s.businessId);
    if (!first) throw new Error("no invoice");

    // Paid during the grace period: no free days.
    d.setNow(trialEnd + 3 * DAY);
    const pay = {
      type: "billing.recordPayment",
      businessId: s.businessId,
      invoiceId: first.id,
      method: "bank_transfer",
      reference: "VIR-42",
    };
    const res = await call<{ paidThrough: string }>(admin, pay, d);
    expect(res.paidThrough).toBe(new Date(addMonths(trialEnd, 1)).toISOString());
    await expectError(call(admin, pay, d), "failed-precondition", "already_paid");

    const sub = await subscription(s.businessId);
    expect(sub.openInvoiceId).toBeNull();
    expect(sub.paidThrough?.toMillis()).toBe(addMonths(trialEnd, 1));
    const paid = (await invoices(s.businessId))[0];
    expect(paid).toMatchObject({
      status: "paid",
      payment: { method: "bank_transfer", reference: "VIR-42", recordedBy: admin.uid },
    });

    // Nothing new until INVOICE_LEAD_DAYS before the paid period ends.
    await sweepAt(addMonths(trialEnd, 1) - INVOICE_LEAD_DAYS * DAY - 60_000);
    expect(await invoices(s.businessId)).toHaveLength(1);
    await sweepAt(addMonths(trialEnd, 1) - INVOICE_LEAD_DAYS * DAY);
    const list = await invoices(s.businessId);
    expect(list).toHaveLength(2);
    expect(list[1]).toMatchObject({ number: 2, status: "open" });
    expect(list[1]?.periodStart.toMillis()).toBe(addMonths(trialEnd, 1));
  });

  it("restart from the payment day once the business was suspended", async () => {
    const s = await setupBusiness();
    const admin = await operator();
    const trialEnd = NOW + TRIAL_DAYS * DAY;
    await sweepAt(trialEnd);
    const [inv] = await invoices(s.businessId);
    const paidAt = trialEnd + (GRACE_DAYS + 10) * DAY;
    d.setNow(paidAt);
    await call(
      admin,
      { type: "billing.recordPayment", businessId: s.businessId, invoiceId: inv?.id, method: "cash", reference: null },
      d,
    );
    const paid = (await invoices(s.businessId))[0];
    expect(paid?.periodStart.toMillis()).toBe(paidAt);
    expect((await subscription(s.businessId)).paidThrough?.toMillis()).toBe(addMonths(paidAt, 1));
  });

  it("can be voided by an operator; the sweep issues a new one", async () => {
    const s = await setupBusiness();
    const admin = await operator();
    const trialEnd = NOW + TRIAL_DAYS * DAY;
    await sweepAt(trialEnd - DAY);
    const [inv] = await invoices(s.businessId);
    await call(admin, { type: "billing.voidInvoice", businessId: s.businessId, invoiceId: inv?.id }, d);
    await expectError(
      call(admin, { type: "billing.voidInvoice", businessId: s.businessId, invoiceId: inv?.id }, d),
      "failed-precondition",
      "invalid_transition",
    );
    expect((await subscription(s.businessId)).openInvoiceId).toBeNull();
    await sweepAt(trialEnd - DAY + 60_000);
    const list = await invoices(s.businessId);
    expect(list.map((i) => [i.number, i.status])).toEqual([
      [1, "void"],
      [2, "open"],
    ]);
  });
});

describe("plan limits", () => {
  it("caps the team (members plus pending invitations) at the plan's limit", async () => {
    const s = await setupBusiness();
    await setDates(s.businessId, NOW - DAY, NOW + 20 * DAY, "starter");
    // Starter: 2 members. The owner is one, one invitation fills the plan.
    await call(s.owner, { type: "invitation.create", businessId: s.businessId, email: null }, d);
    await expectError(
      call(s.owner, { type: "invitation.create", businessId: s.businessId, email: null }, d),
      "failed-precondition",
      "plan_limit",
    );
  });

  it("confirms AI bookings without a deposit on a plan without deposits", async () => {
    const s = await setupBusiness();
    await db
      .doc(`businesses/${s.businessId}/services/${s.serviceId}`)
      .update({ deposit: { type: "fixed", amountMillimes: 20_000 } });
    await setDates(s.businessId, NOW - DAY, NOW + 20 * DAY, "starter");
    const ctx: DomainCtx = { ...d, actor: { type: "ai" }, correlationId: randomUUID(), log: silent };
    const booked = await book(ctx, s.businessId, {
      serviceId: s.serviceId,
      staffId: s.staffId,
      start: at("2026-12-07T09:00"),
      reasonCategory: "cleaning",
      client: { name: "Sami", phone: "+21620999888", preferredLanguage: "fr", consentWhatsapp: true },
      channel: "whatsapp",
      createdBy: { type: "ai" },
      applyClientLimits: true,
    });
    expect(booked).toMatchObject({ status: "confirmed", deposit: null });
  });
});
