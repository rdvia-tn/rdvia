// Integration tests for push notifications to the owner app (ADR-0012) against the emulators.
import { randomUUID } from "node:crypto";
import { Timestamp } from "firebase-admin/firestore";
import { beforeEach, describe, expect, it } from "vitest";
import type { AppointmentRecord, PushDeviceRecord, PushEventRecord } from "@rdvia/shared";
import { deviceId } from "../src/handlers/devices.js";
import type { ConversationDoc } from "../src/messaging/conversations.js";
import { attentionPush, onAppointmentCreated, onConversationUpdated } from "../src/push/events.js";
import { checkPushReceipts, sendPush } from "../src/push/send.js";
import { RetryableError } from "../src/tasks.js";
import { addStaffMember, at, call, db, expectError, makeDeps, NOW, setupBusiness, silent } from "./helpers.js";

const d = makeDeps();
const first = { retryCount: 0, maxAttempts: 5 };
const last = { retryCount: 4, maxAttempts: 5 };
const MIN = 60_000;

const token = () => `ExponentPushToken[${randomUUID().replaceAll("-", "")}]`;
const device = async (t: string) =>
  (await db.doc(`pushDevices/${deviceId(t)}`).get()).data() as PushDeviceRecord<Timestamp> | undefined;
const pushEvent = async (pushId: string) =>
  (await db.doc(`pushEvents/${pushId}`).get()).data() as PushEventRecord<Timestamp> | undefined;

beforeEach(() => {
  d.setNow(NOW);
  d.pushFake.batches.length = 0;
  d.pushFake.next.length = 0;
  d.pushFake.maxBatch = 100;
  d.pushTasks.length = 0;
});

/** A business whose owner (French phone) and staff member (Arabic phone) each registered a device. */
async function setup() {
  const b = await setupBusiness();
  const staff = await addStaffMember(b.businessId);
  const ownerToken = token();
  const staffToken = token();
  await call(b.owner, { type: "device.register", token: ownerToken, platform: "android", language: "fr" }, d);
  await call(staff, { type: "device.register", token: staffToken, platform: "ios", language: "ar" }, d);
  return { ...b, staff, ownerToken, staffToken };
}

const conv = (over: Partial<ConversationDoc>): ConversationDoc =>
  ({
    needsAttention: false,
    handoffReason: null,
    lastMessageAt: Timestamp.fromMillis(NOW),
    ...over,
  }) as ConversationDoc;

describe("devices and preferences", () => {
  it("registers a device for the caller and moves a shared phone to whoever signed in last", async () => {
    const b = await setupBusiness();
    const staff = await addStaffMember(b.businessId);
    const t = token();
    await call(b.owner, { type: "device.register", token: t, platform: "android", language: "fr" }, d);
    expect(await device(t)).toMatchObject({ uid: b.owner.uid, token: t, platform: "android", language: "fr" });

    await call(staff, { type: "device.register", token: t, platform: "android", language: "ar" }, d);
    expect(await device(t)).toMatchObject({ uid: staff.uid, language: "ar" });

    // The previous user signing out elsewhere does not remove the new user's device.
    await call(b.owner, { type: "device.unregister", token: t }, d);
    expect(await device(t)).toMatchObject({ uid: staff.uid });
    await call(staff, { type: "device.unregister", token: t }, d);
    expect(await device(t)).toBeUndefined();
  });

  it("refuses anonymous callers and malformed tokens", async () => {
    const b = await setupBusiness();
    await expectError(
      call(null, { type: "device.register", token: token(), platform: "ios", language: "fr" }, d),
      "unauthenticated",
    );
    await expectError(
      call(b.owner, { type: "device.register", token: "fcm:abc", platform: "ios", language: "fr" }, d),
      "invalid-argument",
    );
  });

  it("stores a member's own preferences, members only", async () => {
    const b = await setup();
    await call(
      b.staff,
      {
        type: "member.setNotifications",
        businessId: b.businessId,
        notifications: { attention: false, bookings: true },
      },
      d,
    );
    const member = (await db.doc(`businesses/${b.businessId}/members/${b.staff.uid}`).get()).data();
    expect(member?.notifications).toEqual({ attention: false, bookings: true });
    const other = await setupBusiness();
    await expectError(
      call(
        other.owner,
        {
          type: "member.setNotifications",
          businessId: b.businessId,
          notifications: { attention: true, bookings: true },
        },
        d,
      ),
      "permission-denied",
    );
  });
});

describe("attentionPush", () => {
  const later = Timestamp.fromMillis(NOW + MIN);
  it("fires when attention starts, the reason changes, or a new missed call arrives", () => {
    expect(attentionPush(conv({}), conv({ needsAttention: true, handoffReason: "client_request" }))).toBe(true);
    expect(attentionPush(undefined, conv({ needsAttention: true }))).toBe(true);
    expect(
      attentionPush(
        conv({ needsAttention: true, handoffReason: "agent_unsure" }),
        conv({ needsAttention: true, handoffReason: "complaint" }),
      ),
    ).toBe(true);
    expect(
      attentionPush(
        conv({ needsAttention: true, handoffReason: "missed_call" }),
        conv({ needsAttention: true, handoffReason: "missed_call", lastMessageAt: later }),
      ),
    ).toBe(true);
  });
  it("stays quiet otherwise", () => {
    expect(attentionPush(conv({}), conv({}))).toBe(false);
    expect(attentionPush(conv({ needsAttention: true }), conv({ needsAttention: false }))).toBe(false);
    expect(attentionPush(conv({ needsAttention: true }), undefined)).toBe(false);
    expect(
      attentionPush(
        conv({ needsAttention: true, handoffReason: "complaint" }),
        conv({ needsAttention: true, handoffReason: "complaint", lastMessageAt: later }),
      ),
    ).toBe(false);
  });
});

describe("attention pushes", () => {
  it("queues once per trigger event and sends in each device's language to members who want it", async () => {
    const b = await setup();
    await call(
      b.staff,
      {
        type: "member.setNotifications",
        businessId: b.businessId,
        notifications: { attention: true, bookings: false },
      },
      d,
    );
    const event = { id: randomUUID(), businessId: b.businessId, conversationId: "conv1" };
    const after = conv({ needsAttention: true, handoffReason: "missed_call" });
    const pushId = await onConversationUpdated(d, event, conv({}), after, silent);
    expect(pushId).toBeTruthy();
    // Firestore triggers deliver at least once: the same event id stores and queues nothing new.
    expect(await onConversationUpdated(d, event, conv({}), after, silent)).toBe(pushId);
    expect(d.pushTasks).toEqual([{ pushId }]);
    expect(await onConversationUpdated(d, { ...event, id: randomUUID() }, after, after, silent)).toBeNull();

    expect(await sendPush(d, { pushId: pushId ?? "" }, first, "corr", silent)).toBe("sent");
    const sent = d.pushFake.batches.flat();
    expect(sent).toHaveLength(2);
    const byToken = new Map(sent.map((m) => [m.token, m]));
    expect(byToken.get(b.ownerToken)).toMatchObject({
      title: "Une conversation vous attend",
      body: "Appel manqué : rappelez le client.",
      data: { kind: "attention", businessId: b.businessId, conversationId: "conv1" },
      channelId: "default",
    });
    expect(byToken.get(b.staffToken)?.body).toBe("مكالمة فائتة: اتصل بالعميل.");
    for (const m of sent) {
      expect(JSON.stringify(m)).not.toContain("Sami");
      expect(JSON.stringify(m)).not.toContain("+216");
    }
    const stored = await pushEvent(pushId ?? "");
    expect(stored?.status).toBe("sent");
    expect(stored?.sentTo.sort()).toEqual([deviceId(b.ownerToken), deviceId(b.staffToken)].sort());
    // A late duplicate task does nothing.
    expect(await sendPush(d, { pushId: pushId ?? "" }, first, "corr", silent)).toBe("stale");
    expect(d.pushFake.batches).toHaveLength(1);
  });

  it("respects a member who turned attention pushes off, and skips when nobody is left", async () => {
    const b = await setup();
    for (const who of [b.owner, b.staff]) {
      await call(
        who,
        {
          type: "member.setNotifications",
          businessId: b.businessId,
          notifications: { attention: false, bookings: true },
        },
        d,
      );
    }
    const pushId = await onConversationUpdated(
      d,
      { id: randomUUID(), businessId: b.businessId, conversationId: "c" },
      conv({}),
      conv({ needsAttention: true, handoffReason: "complaint" }),
      silent,
    );
    expect(await sendPush(d, { pushId: pushId ?? "" }, first, "corr", silent)).toBe("skipped");
    expect(d.pushFake.batches).toHaveLength(0);
    expect((await pushEvent(pushId ?? ""))?.status).toBe("skipped");
  });

  it("forgets devices Expo reports as gone, retries only the devices not sent yet, then dead-letters", async () => {
    const b = await setup();
    const queue = async () =>
      (await onConversationUpdated(
        d,
        { id: randomUUID(), businessId: b.businessId, conversationId: "c" },
        conv({}),
        conv({ needsAttention: true, handoffReason: "error" }),
        silent,
      )) ?? "";

    // One device per batch: the first batch goes through, the second hits a rate limit.
    d.pushFake.maxBatch = 1;
    const pushId = await queue();
    d.pushFake.next.push({ ok: true, tickets: [{ ok: true, ticketId: `tk-${randomUUID()}` }] });
    d.pushFake.next.push({ ok: false, retryable: true, code: "TOO_MANY_REQUESTS" });
    await expect(sendPush(d, { pushId }, first, "corr", silent)).rejects.toBeInstanceOf(RetryableError);
    const firstToken = d.pushFake.batches[0]?.[0]?.token;
    expect((await pushEvent(pushId))?.sentTo).toHaveLength(1);
    expect(await sendPush(d, { pushId }, { retryCount: 1, maxAttempts: 5 }, "corr", silent)).toBe("sent");
    expect(d.pushFake.batches.map((batch) => batch[0]?.token)).toEqual([
      firstToken,
      expect.not.stringMatching(firstToken ?? ""),
      expect.not.stringMatching(firstToken ?? ""),
    ]);

    // A ticket saying the device is gone deletes it at once.
    d.pushFake.maxBatch = 100;
    const second = await queue();
    d.pushFake.next.push({
      ok: true,
      tickets: [
        { ok: false, deviceGone: true, code: "DeviceNotRegistered" },
        { ok: false, deviceGone: true, code: "DeviceNotRegistered" },
      ],
    });
    expect(await sendPush(d, { pushId: second }, first, "corr", silent)).toBe("sent");
    expect(await device(b.ownerToken)).toBeUndefined();
    expect(await device(b.staffToken)).toBeUndefined();

    // With a device again and a refusing provider: last attempt writes a dead letter.
    await call(b.owner, { type: "device.register", token: b.ownerToken, platform: "android", language: "en" }, d);
    const third = await queue();
    d.pushFake.next.push({ ok: false, retryable: false, code: "UNAUTHORIZED" });
    await expect(sendPush(d, { pushId: third }, first, "corr", silent)).rejects.toThrow("push refused: UNAUTHORIZED");
    d.pushFake.next.push({ ok: false, retryable: false, code: "UNAUTHORIZED" });
    expect(await sendPush(d, { pushId: third }, last, "corr", silent)).toBe("dead");
    expect((await pushEvent(third))?.status).toBe("dead");
    const dead = await db.collection("deadLetters").where("payload.pushId", "==", third).get();
    expect(dead.size).toBe(1);
  });
});

describe("booking pushes", () => {
  it("notifies bookings made by the assistant, with day, time and service, never the client", async () => {
    const b = await setup();
    const appt = {
      createdBy: { type: "ai" },
      startAt: Timestamp.fromMillis(at("2026-12-08T09:30")),
      serviceId: b.serviceId,
    } as AppointmentRecord<Timestamp>;
    const event = { id: randomUUID(), businessId: b.businessId, appointmentId: "appt1" };
    expect(
      await onAppointmentCreated(d, event, { ...appt, createdBy: { type: "member", uid: b.owner.uid } }, silent),
    ).toBeNull();
    const pushId = (await onAppointmentCreated(d, event, appt, silent)) ?? "";
    expect(await sendPush(d, { pushId }, first, "corr", silent)).toBe("sent");
    const byToken = new Map(d.pushFake.batches.flat().map((m) => [m.token, m]));
    expect(byToken.get(b.ownerToken)).toMatchObject({
      title: "Nouveau rendez-vous pris par l'assistant",
      body: "Détartrage, mardi 8 décembre à 09:30",
      data: { kind: "booking", businessId: b.businessId, appointmentId: "appt1" },
    });
    expect(byToken.get(b.staffToken)?.body).toContain("09:30");
  });
});

describe("checkPushReceipts", () => {
  it("checks tickets after 15 minutes, deletes gone devices, and looks again when no receipt exists yet", async () => {
    const b = await setup();
    const pushId =
      (await onConversationUpdated(
        d,
        { id: randomUUID(), businessId: b.businessId, conversationId: "c" },
        conv({}),
        conv({ needsAttention: true, handoffReason: "complaint" }),
        silent,
      )) ?? "";
    const okId = `tk-${randomUUID()}`;
    const goneId = `tk-${randomUUID()}`;
    d.pushFake.next.push({
      ok: true,
      tickets: [
        { ok: true, ticketId: okId },
        { ok: true, ticketId: goneId },
      ],
    });
    await sendPush(d, { pushId }, first, "corr", silent);
    const [firstMsg, secondMsg] = d.pushFake.batches[0] ?? [];
    const goneToken = secondMsg?.token ?? "";
    const keptToken = firstMsg?.token ?? "";

    // Too early: nothing of ours is checked.
    d.setNow(NOW + 5 * MIN);
    await checkPushReceipts(d, silent);
    expect(d.pushFake.receiptCalls.flat()).not.toContain(okId);

    // After 15 minutes: one receipt says gone, the other has none yet.
    d.setNow(NOW + 16 * MIN);
    d.pushFake.receiptMap.set(goneId, { ok: false, deviceGone: true, code: "DeviceNotRegistered" });
    await checkPushReceipts(d, silent);
    expect(d.pushFake.receiptCalls.flat()).toEqual(expect.arrayContaining([okId, goneId]));
    expect(await device(goneToken)).toBeUndefined();
    expect(await device(keptToken)).toBeDefined();
    expect((await db.doc(`pushTickets/${goneId}`).get()).exists).toBe(false);
    const pending = (await db.doc(`pushTickets/${okId}`).get()).data();
    expect((pending?.checkAfter as Timestamp).toMillis()).toBe(NOW + 31 * MIN);

    // Later the receipt arrives with another error: the ticket goes, the device stays.
    d.setNow(NOW + 32 * MIN);
    d.pushFake.receiptMap.set(okId, { ok: false, deviceGone: false, code: "MessageRateExceeded" });
    await checkPushReceipts(d, silent);
    expect((await db.doc(`pushTickets/${okId}`).get()).exists).toBe(false);
    expect(await device(keptToken)).toBeDefined();
  });
});
