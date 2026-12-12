// Integration tests for reminders, deposits and payments (ADR-0009, ADR-0010) against the emulators.
import { randomUUID } from "node:crypto";
import { Timestamp } from "firebase-admin/firestore";
import { beforeEach, describe, expect, it } from "vitest";
import { signFlouciPayload } from "@rdvia/payments";
import type { Actor, DomainCtx } from "../src/deps.js";
import { book, changeStatus, reschedule } from "../src/domain/booking.js";
import { expireHolds, requestDepositLink } from "../src/domain/deposits.js";
import { dispatchReminders, sendReminder } from "../src/domain/reminders.js";
import { ensureConversation } from "../src/messaging/notify.js";
import { handlePaymentWebhook, processPayment } from "../src/payments/pipeline.js";
import {
  at,
  call,
  db,
  expectError,
  linkWhatsApp,
  makeDeps,
  NOW,
  recordingLogger,
  setupBusiness,
  silent,
} from "./helpers.js";

const d = makeDeps();
const KEY = "test-private-key";
const DEPOSIT = 20_000;
const MIN = 60_000;
const first = { retryCount: 0, maxAttempts: 5 };
const last = { retryCount: 4, maxAttempts: 5 };

const ctx = (actor: Actor = { type: "ai" }): DomainCtx => ({ ...d, actor, correlationId: randomUUID(), log: silent });

beforeEach(() => {
  d.setNow(NOW);
  d.setConfig({ reminderTemplate: "appointment_reminder" });
  d.fake.sent.length = 0;
  d.reminderTasks.length = 0;
  d.paymentTasks.length = 0;
});

/** A linked business whose cleaning service asks a fixed 20 TND deposit. */
async function setup(deposit = true) {
  const b = await setupBusiness();
  if (deposit) {
    await db
      .doc(`businesses/${b.businessId}/services/${b.serviceId}`)
      .update({ deposit: { type: "fixed", amountMillimes: DEPOSIT } });
  }
  const phoneNumberId = await linkWhatsApp(b.businessId);
  const p = (name: string) => db.collection(`businesses/${b.businessId}/${name}`);
  const phone = `+2162${String(Math.floor(Math.random() * 1e7)).padStart(7, "0")}`;
  const bookAs = (local: string, opts: { actor?: Actor; consent?: boolean } = {}) => {
    const actor = opts.actor ?? { type: "ai" };
    return book(ctx(actor), b.businessId, {
      serviceId: b.serviceId,
      staffId: b.staffId,
      start: at(local),
      reasonCategory: "cleaning",
      client: { name: "Sami", phone, preferredLanguage: "fr", consentWhatsapp: opts.consent ?? true },
      channel: "whatsapp",
      createdBy: actor.type === "member" ? actor : { type: "ai" },
      applyClientLimits: actor.type !== "member",
    });
  };
  /** The client wrote recently: the 24-hour window is open. */
  const openWindow = async (clientId: string) => {
    const { conversationId } = await ensureConversation(ctx(), b.businessId, phone, clientId);
    await p("conversations")
      .doc(conversationId)
      .update({ lastInboundAt: Timestamp.fromMillis(d.now() - MIN) });
    return conversationId;
  };
  return { ...b, phoneNumberId, phone, p, bookAs, openWindow };
}

/** A signed Flouci v2 webhook delivery for a gateway payment. */
function webhook(providerPaymentId: string, event = "payment.succeeded", eventId = randomUUID()) {
  const raw = Buffer.from(
    JSON.stringify({ event, event_id: eventId, payment_id: providerPaymentId, amount: DEPOSIT, currency: "TND" }),
  );
  return {
    method: "POST",
    rawBody: raw,
    headers: { "x-flouci-signature": signFlouciPayload(raw, KEY, Math.floor(d.now() / 1000)) },
  };
}

async function payThroughWebhook(providerPaymentId: string, event = "payment.succeeded") {
  expect(await handlePaymentWebhook(d, webhook(providerPaymentId, event), KEY, silent)).toEqual({
    status: 200,
    body: "OK",
  });
  const task = d.paymentTasks.at(-1);
  if (!task) throw new Error("no payment task");
  return processPayment(d, task, first, randomUUID(), silent);
}

describe("deposit hold", () => {
  it("holds AI bookings that need a deposit; team bookings are confirmed", async () => {
    const s = await setup();
    const held = await s.bookAs("2026-12-07T09:00");
    expect(held).toMatchObject({
      status: "pending_deposit",
      deposit: { amountMillimes: DEPOSIT, holdUntil: NOW + 60 * MIN },
    });
    const appt = (await s.p("appointments").doc(held.appointmentId).get()).data();
    expect(appt).toMatchObject({ status: "pending_deposit", deposit: { paymentId: null, paidAt: null } });

    const team = await s.bookAs("2026-12-07T11:00", { actor: { type: "member", uid: s.owner.uid } });
    expect(team).toMatchObject({ status: "confirmed", deposit: null });
  });

  it("creates one payment link for the rest of the hold and reuses it while open", async () => {
    const s = await setup();
    const held = await s.bookAs("2026-12-07T09:00");
    d.setNow(NOW + 10 * MIN);
    const link = await requestDepositLink(ctx(), s.businessId, held.appointmentId, held.clientId);
    expect(link).toMatchObject({ amountMillimes: DEPOSIT, holdUntil: NOW + 60 * MIN });
    expect(link.link).toMatch(/^https:\/\/checkout\.test\//);
    const request = d.pay.created.at(-1);
    expect(request).toMatchObject({
      amountMillimes: DEPOSIT,
      trackingId: link.paymentId,
      timeoutSeconds: 50 * 60,
      webhookUrl: "https://hooks.test/flouciWebhook",
    });
    const payment = (await s.p("payments").doc(link.paymentId).get()).data();
    expect(payment).toMatchObject({ status: "pending", clientId: held.clientId, provider: "flouci" });

    const created = d.pay.created.length;
    const again = await requestDepositLink(ctx(), s.businessId, held.appointmentId, held.clientId);
    expect(again.paymentId).toBe(link.paymentId);
    expect(d.pay.created).toHaveLength(created);

    // Another client cannot ask for this appointment's link.
    await expect(requestDepositLink(ctx(), s.businessId, held.appointmentId, "someone-else")).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("refuses links when too little time is left, or the gateway or config is unavailable", async () => {
    const s = await setup();
    const held = await s.bookAs("2026-12-07T09:00");
    d.pay.nextCreate.push({ ok: false, retryable: true, code: "http_503" });
    await expect(requestDepositLink(ctx(), s.businessId, held.appointmentId)).rejects.toMatchObject({
      code: "payment_unavailable",
    });
    d.setConfig({ paymentWebhookUrl: "" });
    await expect(requestDepositLink(ctx(), s.businessId, held.appointmentId)).rejects.toMatchObject({
      code: "payment_unavailable",
    });
    d.setConfig({ paymentWebhookUrl: "https://hooks.test/flouciWebhook" });
    d.setNow(NOW + 56 * MIN);
    await expect(requestDepositLink(ctx(), s.businessId, held.appointmentId)).rejects.toMatchObject({
      code: "deposit_expired",
    });

    const plain = await setup(false);
    const confirmed = await plain.bookAs("2026-12-07T09:00");
    await expect(requestDepositLink(ctx(), plain.businessId, confirmed.appointmentId)).rejects.toMatchObject({
      code: "deposit_not_required",
    });
  });
});

describe("payment webhook", () => {
  it("rejects bad signatures and other methods before reading the body", async () => {
    const delivery = webhook("FP1");
    expect(await handlePaymentWebhook(d, { ...delivery, method: "GET" }, KEY, silent)).toMatchObject({ status: 405 });
    expect(await handlePaymentWebhook(d, delivery, "wrong-key", silent)).toMatchObject({ status: 401 });
    expect(await handlePaymentWebhook(d, { ...delivery, headers: {} }, KEY, silent)).toMatchObject({ status: 401 });
    d.setNow(NOW + 10 * MIN);
    expect(await handlePaymentWebhook(d, delivery, KEY, silent)).toMatchObject({ status: 401 });
    expect(d.paymentTasks).toHaveLength(0);
  });

  it("stores each event once and queues it; a retried delivery is acknowledged only", async () => {
    const eventId = randomUUID();
    const delivery = webhook("FP-dup", "payment.succeeded", eventId);
    expect(await handlePaymentWebhook(d, delivery, KEY, silent)).toMatchObject({ status: 200 });
    expect(await handlePaymentWebhook(d, delivery, KEY, silent)).toMatchObject({ status: 200 });
    expect(d.paymentTasks).toHaveLength(1);
  });

  it("forgets the event when it cannot be queued, so the gateway's retry is processed", async () => {
    const failing = { ...d, enqueuePayment: () => Promise.reject(new Error("queue down")) };
    const delivery = webhook("FP-fail");
    expect(await handlePaymentWebhook(failing, delivery, KEY, silent)).toMatchObject({ status: 500 });
    expect(await handlePaymentWebhook(d, delivery, KEY, silent)).toMatchObject({ status: 200 });
    expect(d.paymentTasks).toHaveLength(1);
  });

  it("acknowledges unknown event types without queueing", async () => {
    const delivery = webhook("FP2", "payment.refunded");
    expect(await handlePaymentWebhook(d, delivery, KEY, silent)).toMatchObject({ status: 200 });
    expect(d.paymentTasks).toHaveLength(0);
  });
});

describe("processPayment", () => {
  it("confirms a held booking paid in time and tells the client", async () => {
    const s = await setup();
    const held = await s.bookAs("2026-12-07T09:00");
    const link = await requestDepositLink(ctx(), s.businessId, held.appointmentId);
    await s.openWindow(held.clientId);
    const gatewayId = (await s.p("payments").doc(link.paymentId).get()).get("providerPaymentId") as string;
    d.pay.settle(gatewayId, "succeeded");

    expect(await payThroughWebhook(gatewayId)).toBe("confirmed");
    expect((await s.p("payments").doc(link.paymentId).get()).data()).toMatchObject({ status: "paid", method: "card" });
    const appt = await s.p("appointments").doc(held.appointmentId).get();
    expect(appt.get("status")).toBe("confirmed");
    expect(appt.get("deposit.paidAt")).toBeTruthy();
    expect(d.fake.sent.at(-1)?.content).toMatchObject({ kind: "text" });
    expect(JSON.stringify(d.fake.sent.at(-1)?.content)).toContain("Paiement reçu");

    // The same payment announced again changes nothing.
    expect(await payThroughWebhook(gatewayId)).toBe("already_applied");
  });

  it("retries while the gateway still reports pending after announcing success", async () => {
    const s = await setup();
    const held = await s.bookAs("2026-12-07T09:00");
    const link = await requestDepositLink(ctx(), s.businessId, held.appointmentId);
    const gatewayId = (await s.p("payments").doc(link.paymentId).get()).get("providerPaymentId") as string;
    d.pay.settle(gatewayId, "pending");
    await expect(payThroughWebhook(gatewayId)).rejects.toThrow(/still pending/);
    // Queued event stays queued for the retry, which now sees the payment.
    d.pay.settle(gatewayId, "succeeded");
    const task = d.paymentTasks.at(-1);
    if (!task) throw new Error("no task");
    expect(await processPayment(d, task, { retryCount: 1, maxAttempts: 8 }, randomUUID(), silent)).toBe("confirmed");
  });

  it("never confirms on a different amount", async () => {
    const s = await setup();
    const held = await s.bookAs("2026-12-07T09:00");
    const link = await requestDepositLink(ctx(), s.businessId, held.appointmentId);
    const gatewayId = (await s.p("payments").doc(link.paymentId).get()).get("providerPaymentId") as string;
    d.pay.settle(gatewayId, "succeeded", 1_000);
    expect(await payThroughWebhook(gatewayId)).toBe("amount_mismatch");
    expect((await s.p("appointments").doc(held.appointmentId).get()).get("status")).toBe("pending_deposit");
    expect((await s.p("payments").doc(link.paymentId).get()).get("status")).toBe("pending");
  });

  it("records failed payments and keeps the hold running", async () => {
    const s = await setup();
    const held = await s.bookAs("2026-12-07T09:00");
    const link = await requestDepositLink(ctx(), s.businessId, held.appointmentId);
    const gatewayId = (await s.p("payments").doc(link.paymentId).get()).get("providerPaymentId") as string;
    d.pay.settle(gatewayId, "failed");
    expect(await payThroughWebhook(gatewayId, "payment.failed")).toBe("failed");
    expect((await s.p("appointments").doc(held.appointmentId).get()).get("status")).toBe("pending_deposit");
  });

  it("writes a dead letter when verification keeps failing", async () => {
    const s = await setup();
    const held = await s.bookAs("2026-12-07T09:00");
    const link = await requestDepositLink(ctx(), s.businessId, held.appointmentId);
    const gatewayId = (await s.p("payments").doc(link.paymentId).get()).get("providerPaymentId") as string;
    d.pay.verified.set(gatewayId, { ok: false, retryable: true, code: "http_503" });
    await handlePaymentWebhook(d, webhook(gatewayId), KEY, silent);
    const task = d.paymentTasks.at(-1);
    if (!task) throw new Error("no task");
    await expect(processPayment(d, task, first, randomUUID(), silent)).rejects.toThrow(/verify failed/);
    expect(await processPayment(d, task, last, randomUUID(), silent)).toBe("skipped");
    expect((await db.doc(`paymentEvents/${task.eventId}`).get()).get("status")).toBe("dead");
  });
});

describe("hold expiry", () => {
  it("releases unpaid holds, expires the link, cancels reminders; a late payment is flagged for refund", async () => {
    const s = await setup();
    const held = await s.bookAs("2026-12-07T09:00");
    const link = await requestDepositLink(ctx(), s.businessId, held.appointmentId);
    const conversationId = await s.openWindow(held.clientId);

    d.setNow(NOW + 61 * MIN);
    expect(await expireHolds(d, silent, randomUUID())).toBeGreaterThanOrEqual(1);
    const appt = (await s.p("appointments").doc(held.appointmentId).get()).data();
    expect(appt).toMatchObject({ status: "cancelled", lockIds: [] });
    expect((await s.p("payments").doc(link.paymentId).get()).get("status")).toBe("expired");
    const reminders = await s.p("reminders").where("appointmentId", "==", held.appointmentId).get();
    expect(reminders.docs.every((r) => r.get("status") === "cancelled")).toBe(true);
    expect(JSON.stringify(d.fake.sent.at(-1)?.content)).toContain("libéré");

    // The slot is free again.
    const again = await s.bookAs("2026-12-07T09:00", { actor: { type: "member", uid: s.owner.uid } });
    expect(again.status).toBe("confirmed");

    // Paid after release: expired link is not pending any more, so the payment is not applied twice. Simulate a
    // gateway that still took the money on a link we had marked pending (race with the sweep).
    await s.p("payments").doc(link.paymentId).update({ status: "pending" });
    const gatewayId = (await s.p("payments").doc(link.paymentId).get()).get("providerPaymentId") as string;
    d.pay.settle(gatewayId, "succeeded");
    expect(await payThroughWebhook(gatewayId)).toBe("paid_late");
    expect((await s.p("payments").doc(link.paymentId).get()).get("status")).toBe("paid_late");
    const conv = (await s.p("conversations").doc(conversationId).get()).data();
    expect(conv).toMatchObject({ needsAttention: true });

    // The owner records the refund done in the gateway's dashboard; only late payments can be refunded.
    await call(s.owner, { type: "payment.markRefunded", businessId: s.businessId, paymentId: link.paymentId });
    expect((await s.p("payments").doc(link.paymentId).get()).get("status")).toBe("refunded");
    await expectError(
      call(s.owner, { type: "payment.markRefunded", businessId: s.businessId, paymentId: link.paymentId }),
      "failed-precondition",
    );
  });

  it("leaves paid and unexpired holds alone", async () => {
    const s = await setup();
    const held = await s.bookAs("2026-12-07T09:00");
    d.setNow(NOW + 30 * MIN);
    await expireHolds(d, silent, randomUUID());
    expect((await s.p("appointments").doc(held.appointmentId).get()).get("status")).toBe("pending_deposit");
  });
});

describe("reminders", () => {
  it("plans reminders at booking, re-plans on move, cancels when cancelled", async () => {
    const s = await setup(false);
    const booked = await s.bookAs("2026-12-07T09:00");
    const due = async () =>
      (await s.p("reminders").where("appointmentId", "==", booked.appointmentId).orderBy("dueAt").get()).docs.map(
        (r): unknown[] => [r.get("offsetMin"), (r.get("dueAt") as Timestamp).toMillis(), r.get("status")],
      );
    expect(await due()).toEqual([
      [1440, at("2026-12-06T09:00"), "scheduled"],
      [120, at("2026-12-07T07:00"), "scheduled"],
    ]);

    await reschedule(ctx({ type: "member", uid: s.owner.uid }), s.businessId, {
      appointmentId: booked.appointmentId,
      start: at("2026-12-07T10:00"),
      staffId: null,
      applyClientLimits: false,
    });
    expect(await due()).toEqual([
      [1440, at("2026-12-06T10:00"), "scheduled"],
      [120, at("2026-12-07T08:00"), "scheduled"],
    ]);

    await changeStatus(ctx({ type: "member", uid: s.owner.uid }), s.businessId, booked.appointmentId, "cancelled");
    expect((await due()).map((r) => r[2])).toEqual(["cancelled", "cancelled"]);
  });

  it("uses the business's offsets and skips those too close to now", async () => {
    const s = await setup(false);
    await db.doc(`businesses/${s.businessId}`).update({ "settings.reminderOffsetsMin": [60, 2880] });
    const booked = await s.bookAs("2026-12-07T09:00");
    const r = await s.p("reminders").where("appointmentId", "==", booked.appointmentId).get();
    // 2880 (two days before) is already past.
    expect(r.docs.map((x) => x.get("offsetMin") as number)).toEqual([60]);
  });

  it("queues reminders due soon once, skips late ones, and sends the approved template", async () => {
    const s = await setup(false);
    const booked = await s.bookAs("2026-12-07T09:00");
    const dayBefore = `${booked.appointmentId}_1440`;

    d.setNow(at("2026-12-06T08:52"));
    await dispatchReminders(d, silent);
    const mine = d.reminderTasks.filter((t) => t.task.businessId === s.businessId);
    expect(mine).toEqual([
      {
        task: { businessId: s.businessId, reminderId: dayBefore, dueAt: at("2026-12-06T09:00") },
        at: at("2026-12-06T09:00"),
        id: expect.any(String) as string,
      },
    ]);
    expect((await s.p("reminders").doc(dayBefore).get()).get("status")).toBe("queued");
    await dispatchReminders(d, silent);
    expect(d.reminderTasks.filter((t) => t.task.businessId === s.businessId)).toHaveLength(1);

    d.setNow(at("2026-12-06T09:00"));
    const task = mine[0]?.task;
    if (!task) throw new Error("no reminder task");
    const logs = recordingLogger();
    expect(await sendReminder(d, task, first, randomUUID(), logs)).toBe("sent");
    // The delivery SLO counts this send as on time (metrics.tf reads `timeliness`).
    expect(logs.entries.find((e) => e.message === "reminder sent")?.fields).toMatchObject({
      businessId: s.businessId,
      lateMs: 0,
      timeliness: "on_time",
    });
    const sent = d.fake.sent.at(-1);
    expect(sent).toMatchObject({
      from: s.phoneNumberId,
      to: s.phone,
      content: {
        kind: "template",
        name: "appointment_reminder",
        language: "fr",
        params: ["Sami", "Cabinet El Menzah", "Détartrage", expect.stringMatching(/lundi 7 décembre/), "09:00"],
      },
    });
    expect((await s.p("reminders").doc(dayBefore).get()).data()).toMatchObject({ status: "sent", attempts: 1 });
    // A duplicate task is stale.
    expect(await sendReminder(d, task, first, randomUUID(), silent)).toBe("stale");
    expect(d.fake.sent.filter((m) => m.to === s.phone)).toHaveLength(1);

    // The dispatcher was down: the two-hours-before reminder is found 40 minutes late and skipped.
    d.setNow(at("2026-12-07T07:40"));
    const dispatchLogs = recordingLogger();
    await dispatchReminders(d, dispatchLogs);
    expect((await s.p("reminders").doc(`${booked.appointmentId}_120`).get()).data()).toMatchObject({
      status: "skipped",
      skipReason: "late",
    });
    // A missed reminder is logged on its own line so the delivery SLO counts it as bad.
    expect(dispatchLogs.entries).toContainEqual({
      level: "warn",
      message: "reminder missed",
      fields: { businessId: s.businessId, reminderId: `${booked.appointmentId}_120`, lateMs: 40 * 60_000 },
    });
  });

  it("skips reminders without consent, after a move, or for unconfirmed bookings", async () => {
    const s = await setup(false);
    const queue = async (id: string, dueAt: number) => {
      await s.p("reminders").doc(id).update({ status: "queued" });
      return sendReminder(d, { businessId: s.businessId, reminderId: id, dueAt }, first, randomUUID(), silent);
    };

    const noConsent = await s.bookAs("2026-12-07T09:00", { consent: false });
    expect(await queue(`${noConsent.appointmentId}_120`, at("2026-12-07T07:00"))).toBe("skipped:no_consent");

    // Moved without re-planning (stale due time on the task): the reminder doc due time still matches, the
    // appointment's does not.
    const moved = await s.bookAs("2026-12-07T11:00");
    await s
      .p("appointments")
      .doc(moved.appointmentId)
      .update({ startAt: Timestamp.fromMillis(at("2026-12-07T12:00")) });
    expect(await queue(`${moved.appointmentId}_120`, at("2026-12-07T09:00"))).toBe("skipped:moved");

    const held = await setup();
    const pending = await held.bookAs("2026-12-07T09:00");
    await held.p("reminders").doc(`${pending.appointmentId}_120`).update({ status: "queued" });
    expect(
      await sendReminder(
        d,
        { businessId: held.businessId, reminderId: `${pending.appointmentId}_120`, dueAt: at("2026-12-07T07:00") },
        first,
        randomUUID(),
        silent,
      ),
    ).toBe("skipped:not_confirmed");

    d.setConfig({ reminderTemplate: "" });
    const noTemplate = await s.bookAs("2026-12-07T10:00");
    expect(await queue(`${noTemplate.appointmentId}_120`, at("2026-12-07T08:00"))).toBe("skipped:not_linked");
  });

  it("retries a retryable send and fails on the last attempt", async () => {
    const s = await setup(false);
    const booked = await s.bookAs("2026-12-07T09:00");
    const id = `${booked.appointmentId}_120`;
    await s.p("reminders").doc(id).update({ status: "queued" });
    const task = { businessId: s.businessId, reminderId: id, dueAt: at("2026-12-07T07:00") };
    d.setNow(task.dueAt);
    d.fake.next.push({
      ok: false,
      retryable: true,
      windowClosed: false,
      code: "131000",
      title: "Something went wrong",
    });
    await expect(sendReminder(d, task, first, randomUUID(), silent)).rejects.toThrow(/send failed/);
    d.fake.next.push({
      ok: false,
      retryable: true,
      windowClosed: false,
      code: "131000",
      title: "Something went wrong",
    });
    expect(await sendReminder(d, task, last, randomUUID(), silent)).toBe("failed");
    expect((await s.p("reminders").doc(id).get()).get("status")).toBe("failed");
  });
});

describe("attendance", () => {
  it("counts no-shows and completed visits on the client", async () => {
    const s = await setup(false);
    const member = ctx({ type: "member", uid: s.owner.uid });
    const a = await s.bookAs("2026-12-07T09:00");
    const b2 = await s.bookAs("2026-12-07T11:00");
    await changeStatus(member, s.businessId, a.appointmentId, "no_show");
    await changeStatus(member, s.businessId, b2.appointmentId, "completed");
    expect((await s.p("clients").doc(a.clientId).get()).get("stats")).toEqual({ noShows: 1, completed: 1 });
  });

  it("records a deposit settled outside Rdvia when the team confirms a held booking", async () => {
    const s = await setup();
    const held = await s.bookAs("2026-12-07T09:00");
    await changeStatus(ctx({ type: "member", uid: s.owner.uid }), s.businessId, held.appointmentId, "confirmed");
    const appt = await s.p("appointments").doc(held.appointmentId).get();
    expect(appt.get("status")).toBe("confirmed");
    expect(appt.get("deposit.paidAt")).toBeTruthy();
  });
});

describe("client data rights with payments", () => {
  it("exports payments; delete removes reminders and anonymises payments", async () => {
    const s = await setup();
    const held = await s.bookAs("2026-12-07T09:00");
    const link = await requestDepositLink(ctx(), s.businessId, held.appointmentId);
    const exported = await call<{ payments: { id: string }[] }>(s.owner, {
      type: "client.export",
      businessId: s.businessId,
      clientId: held.clientId,
    });
    expect(exported.payments.map((x) => x.id)).toEqual([link.paymentId]);

    await call(s.owner, { type: "client.delete", businessId: s.businessId, clientId: held.clientId });
    expect((await s.p("reminders").where("appointmentId", "==", held.appointmentId).get()).size).toBe(0);
    expect((await s.p("payments").doc(link.paymentId).get()).get("clientId")).toBe("deleted");
  });
});
