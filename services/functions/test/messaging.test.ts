// Integration tests for the WhatsApp pipeline (webhook → task → agent → reply), inbox commands and team
// invitations, against the Firestore + Auth emulators with a fake channel and scripted LLM responses.
import { randomUUID } from "node:crypto";
import { Timestamp } from "firebase-admin/firestore";
import { describe, expect, it } from "vitest";
import { ScriptedProvider } from "@rdvia/agent";
import { signPayload } from "@rdvia/channels";
import type { ConversationRecord, MessageRecord, WebhookEventRecord } from "@rdvia/shared";
import { agentTools } from "../src/messaging/agentTools.js";
import { businessView } from "../src/messaging/context.js";
import { processInbound, RetryableError, toHistory } from "../src/messaging/inbound.js";
import { eventIdFor, handleWhatsAppWebhook } from "../src/messaging/webhook.js";
import { loadBusiness } from "../src/domain/schedule.js";
import { paths } from "../src/paths.js";
import {
  addStaffMember,
  auth,
  book,
  call,
  db,
  expectError,
  linkWhatsApp,
  makeDeps,
  newUser,
  NOW,
  setupBusiness,
  silent,
  type TestDeps,
} from "./helpers.js";

const SECRETS = { appSecret: "test-app-secret", verifyToken: "test-verify-token" };
const PHONE = "+21620123456";

type Conv = ConversationRecord<Timestamp>;
type Msg = MessageRecord<Timestamp>;

function inboundPayload(
  phoneNumberId: string,
  messages: { id: string; text?: string; type?: string; from?: string | null; userId?: string; ts?: number }[],
  statuses: { id: string; status: string; ts?: number; code?: number }[] = [],
) {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "waba",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "21670000000", phone_number_id: phoneNumberId },
              contacts: messages.map((m) => ({
                profile: { name: "Sami" },
                ...(m.from === null ? {} : { wa_id: (m.from ?? PHONE).slice(1) }),
                ...(m.userId ? { user_id: m.userId } : {}),
              })),
              messages: messages.map((m) => ({
                ...(m.from === null ? {} : { from: (m.from ?? PHONE).slice(1) }),
                ...(m.userId ? { from_user_id: m.userId } : {}),
                id: m.id,
                timestamp: String(Math.floor((m.ts ?? NOW) / 1000)),
                type: m.type ?? "text",
                ...((m.type ?? "text") === "text" ? { text: { body: m.text ?? "Bonjour" } } : {}),
              })),
              statuses: statuses.map((s) => ({
                id: s.id,
                status: s.status,
                timestamp: String(Math.floor((s.ts ?? NOW) / 1000)),
                recipient_id: PHONE.slice(1),
                ...(s.code ? { errors: [{ code: s.code, title: "Failed" }] } : {}),
              })),
            },
          },
        ],
      },
    ],
  };
}

function post(d: TestDeps, body: unknown, secret = SECRETS.appSecret) {
  const raw = Buffer.from(JSON.stringify(body));
  return handleWhatsAppWebhook(
    d,
    { method: "POST", query: {}, rawBody: raw, headers: { "x-hub-signature-256": signPayload(raw, secret) } },
    SECRETS,
    silent,
    "test",
  );
}

const run = (d: TestDeps, eventId: string, retryCount = 0, maxAttempts = 5) =>
  processInbound(d, { eventId }, { retryCount, maxAttempts }, randomUUID(), silent);

/** Business with a linked number, fresh deps, and helpers to receive a message and find its conversation. */
async function setup() {
  const b = await setupBusiness();
  const phoneNumberId = await linkWhatsApp(b.businessId);
  const d = makeDeps();
  const p = paths(db, b.businessId);
  const receive = async (text: string, extra: Partial<Parameters<typeof inboundPayload>[1][number]> = {}) => {
    const id = `wamid.${randomUUID()}`;
    const res = await post(d, inboundPayload(phoneNumberId, [{ id, text, ...extra }]));
    expect(res.status).toBe(200);
    return eventIdFor(id);
  };
  const conversation = async () => {
    const snap = await p.conversations.get();
    expect(snap.docs).toHaveLength(1);
    const doc = snap.docs[0];
    if (!doc) throw new Error("no conversation");
    const messages = await p.messages(doc.id).orderBy("createdAt").get();
    return {
      id: doc.id,
      conv: doc.data() as Conv,
      messages: messages.docs.map((m) => ({ id: m.id, ...(m.data() as Msg) })),
    };
  };
  return { ...b, phoneNumberId, d, p, receive, conversation };
}

describe("webhook", () => {
  it("answers the subscription check only with the right token", async () => {
    const d = makeDeps();
    const query = { "hub.mode": "subscribe", "hub.verify_token": SECRETS.verifyToken, "hub.challenge": "1158201444" };
    const ok = await handleWhatsAppWebhook(
      d,
      { method: "GET", query, rawBody: undefined, headers: {} },
      SECRETS,
      silent,
      "test",
    );
    expect(ok).toEqual({ status: 200, body: "1158201444" });
    const bad = await handleWhatsAppWebhook(
      d,
      { method: "GET", query: { ...query, "hub.verify_token": "nope" }, rawBody: undefined, headers: {} },
      SECRETS,
      silent,
      "test",
    );
    expect(bad.status).toBe(403);
  });

  it("rejects unsigned or wrongly signed deliveries without storing anything", async () => {
    const s = await setup();
    const id = `wamid.${randomUUID()}`;
    expect((await post(s.d, inboundPayload(s.phoneNumberId, [{ id }]), "wrong-secret")).status).toBe(401);
    const raw = Buffer.from(JSON.stringify(inboundPayload(s.phoneNumberId, [{ id }])));
    const unsigned = await handleWhatsAppWebhook(
      s.d,
      { method: "POST", query: {}, rawBody: raw, headers: {} },
      SECRETS,
      silent,
      "test",
    );
    expect(unsigned.status).toBe(401);
    expect((await db.doc(`webhookEvents/${eventIdFor(id)}`).get()).exists).toBe(false);
    expect(s.d.tasks).toHaveLength(0);
  });

  it("stores each message once and enqueues one task, even when Meta retries", async () => {
    const s = await setup();
    const id = `wamid.${randomUUID()}`;
    const body = inboundPayload(s.phoneNumberId, [{ id, text: "Bonjour" }]);
    expect((await post(s.d, body)).status).toBe(200);
    expect((await post(s.d, body)).status).toBe(200);
    expect(s.d.tasks).toEqual([{ eventId: eventIdFor(id) }]);
    const event = (await db.doc(`webhookEvents/${eventIdFor(id)}`).get()).data() as WebhookEventRecord<Timestamp>;
    expect(event).toMatchObject({
      businessId: s.businessId,
      status: "queued",
      message: { fromPhone: PHONE, text: "Bonjour" },
    });
  });

  it("ignores numbers that are not linked and answers 500 when the queue fails, so Meta retries", async () => {
    const s = await setup();
    const res = await post(s.d, inboundPayload("unknown-number", [{ id: `wamid.${randomUUID()}` }]));
    expect(res.status).toBe(200);
    expect(s.d.tasks).toHaveLength(0);

    const failing: TestDeps = { ...s.d, enqueueInbound: () => Promise.reject(new Error("queue down")) };
    const id = `wamid.${randomUUID()}`;
    await expect(post(failing, inboundPayload(s.phoneNumberId, [{ id }]))).rejects.toThrow("queue down");
    expect((await db.doc(`webhookEvents/${eventIdFor(id)}`).get()).exists).toBe(false);
    expect((await post(s.d, inboundPayload(s.phoneNumberId, [{ id }]))).status).toBe(200);
    expect(s.d.tasks).toEqual([{ eventId: eventIdFor(id) }]);
  });
});

describe("processInbound", () => {
  it("does not answer once the subscription is suspended: the team is asked to reply (ADR-0015)", async () => {
    const s = await setup();
    await db.doc(`businesses/${s.businessId}`).update({
      "subscription.trialEndsAt": Timestamp.fromMillis(s.d.now() - 30 * 86_400_000),
    });
    const eventId = await s.receive("Bonjour");
    expect(await run(s.d, eventId)).toBe("ai_paused");
    expect(s.d.fake.sent).toHaveLength(0);
    const { conv, messages } = await s.conversation();
    expect(conv).toMatchObject({ mode: "ai", needsAttention: true, handoffReason: "ai_paused" });
    expect(messages.map((m) => m.direction)).toEqual(["in"]);
  });

  it("without a model, hands the conversation to the team and sends the fallback reply once", async () => {
    const s = await setup();
    const eventId = await s.receive("Bonjour, je voudrais un rendez-vous");
    expect(await run(s.d, eventId)).toBe("replied");

    const { conv, messages } = await s.conversation();
    expect(conv).toMatchObject({
      clientPhone: PHONE,
      profileName: "Sami",
      mode: "human",
      needsAttention: true,
      handoffReason: "agent_unsure",
      unreadCount: 1,
      lastMessageDirection: "out",
    });
    expect(messages.map((m) => [m.direction, m.sender.type, m.status])).toEqual([
      ["in", "client", "received"],
      ["out", "ai", "sent"],
    ]);
    expect(s.d.fake.sent).toHaveLength(1);
    expect(s.d.fake.sent[0]).toMatchObject({ from: s.phoneNumberId, to: PHONE, content: { kind: "text" } });
    expect(s.d.fake.sent[0]?.content).toMatchObject({ text: expect.stringContaining("équipe") as unknown });
    expect(s.d.fake.read).toHaveLength(1);
    expect((await db.doc(`webhookEvents/${eventId}`).get()).get("status")).toBe("done");

    expect(await run(s.d, eventId)).toBe("skipped");
    expect(s.d.fake.sent).toHaveLength(1);
  });

  it("books through the agent tools and links the client to the conversation", async () => {
    const s = await setup();
    const provider = new ScriptedProvider([
      {
        stop: "tool_calls",
        content: [
          {
            type: "tool_call",
            id: "t1",
            name: "check_availability",
            input: { service_id: s.serviceId, date: "2026-12-07", staff_id: null },
          },
        ],
      },
      {
        stop: "tool_calls",
        content: [
          {
            type: "tool_call",
            id: "t2",
            name: "create_booking",
            input: {
              service_id: s.serviceId,
              staff_id: s.staffId,
              start_at: "2026-12-07T09:00:00+01:00",
              reason_category: "cleaning",
              client_name: "Sami Ben Ali",
              client_language: "fr",
              client_phone: null,
              reminders_opt_in: true,
            },
          },
        ],
      },
      { stop: "end", content: [{ type: "text", text: "C'est réservé pour lundi 7 décembre à 09:00." }] },
    ]);
    s.d.setLlm(provider);
    const eventId = await s.receive("Oui je confirme lundi 9h, Sami Ben Ali");
    expect(await run(s.d, eventId)).toBe("replied");

    // What the model saw: business context with the service id, the client's message as the last turn.
    const first = provider.requests[0];
    expect(first?.businessContext).toContain(s.serviceId);
    expect(first?.turnContext).toContain("2026-12-06 08:00 (Sunday)");
    expect(first?.messages.at(-1)?.content[0]).toEqual({
      type: "text",
      text: "Oui je confirme lundi 9h, Sami Ben Ali",
    });
    const availability = provider.requests[1]?.messages.at(-1)?.content[0];
    expect(availability).toMatchObject({ type: "tool_result", isError: false });
    expect(JSON.stringify(availability)).toContain("2026-12-07T09:00:00+01:00");

    const appts = await s.p.appointments.get();
    expect(appts.docs).toHaveLength(1);
    expect(appts.docs[0]?.data()).toMatchObject({
      channel: "whatsapp",
      createdBy: { type: "ai" },
      status: "confirmed",
      clientName: "Sami Ben Ali",
    });
    const clients = await s.p.clients.where("phone", "==", PHONE).get();
    expect(clients.docs[0]?.data()).toMatchObject({
      preferredLanguage: "fr",
      consent: { whatsapp: { granted: true, source: "whatsapp" } },
    });
    const { conv, messages } = await s.conversation();
    expect(conv).toMatchObject({ mode: "ai", needsAttention: false, clientId: clients.docs[0]?.id });
    expect(messages.at(-1)).toMatchObject({ text: "C'est réservé pour lundi 7 décembre à 09:00.", status: "sent" });
    const audit = await s.p.auditLog.where("action", "==", "appointment.create").get();
    expect(audit.docs[0]?.get("actor")).toEqual({ type: "ai" });
    // Default reminders: the day before (due in 1 h) and two hours before.
    const reminders = await s.p.reminders.orderBy("dueAt").get();
    expect(reminders.docs.map((r): unknown[] => [r.get("offsetMin"), r.get("status")])).toEqual([
      [1440, "scheduled"],
      [120, "scheduled"],
    ]);
  });

  it("answers a burst of messages once, from the newest task, with the messages merged", async () => {
    const s = await setup();
    const provider = new ScriptedProvider([{ stop: "end", content: [{ type: "text", text: "Bonjour Sami !" }] }]);
    s.d.setLlm(provider);
    // Each webhook delivery is stored at its own receive time (a frozen clock would tie on createdAt).
    s.d.setNow(NOW - 1);
    const first = await s.receive("Bonjour", { ts: NOW - 2000 });
    s.d.setNow(NOW);
    const second = await s.receive("je voudrais un rdv", { ts: NOW - 1000 });
    expect(await run(s.d, first)).toBe("superseded");
    expect(await run(s.d, second)).toBe("replied");
    expect(s.d.fake.sent).toHaveLength(1);
    expect(provider.requests[0]?.messages).toEqual([
      { role: "user", content: [{ type: "text", text: "Bonjour\nje voudrais un rdv" }] },
    ]);
    expect((await s.conversation()).conv.unreadCount).toBe(2);
  });

  it("stays silent while a member handles the conversation", async () => {
    const s = await setup();
    await run(s.d, await s.receive("Bonjour")); // offline provider: handed off
    s.d.setLlm(new ScriptedProvider([]));
    expect(await run(s.d, await s.receive("Allô ?"))).toBe("human_mode");
    expect(s.d.fake.sent).toHaveLength(1);
  });

  it("hands off unsupported messages and users without a phone number", async () => {
    const s = await setup();
    s.d.setLlm(new ScriptedProvider([]));
    expect(await run(s.d, await s.receive("", { type: "audio" }))).toBe("unsupported");
    const { conv, messages } = await s.conversation();
    expect(conv).toMatchObject({ mode: "human", handoffReason: "unsupported_message", lastMessageDirection: "out" });
    expect(messages[0]).toMatchObject({ kind: "unsupported", providerType: "audio", text: null });

    const t = await setup();
    t.d.setLlm(new ScriptedProvider([]));
    expect(await run(t.d, await t.receive("Bonjour", { from: null, userId: "TN.123" }))).toBe("no_phone");
    expect((await t.conversation()).conv).toMatchObject({
      clientPhone: null,
      clientUserId: "TN.123",
      needsAttention: true,
      handoffReason: "no_phone_number",
    });
    expect(t.d.fake.sent).toHaveLength(0);
  });

  it("retries a failed send without running the agent again, then dead-letters on the last attempt", async () => {
    const s = await setup();
    s.d.setLlm(new ScriptedProvider([{ stop: "end", content: [{ type: "text", text: "Bonjour !" }] }]));
    const outage = { ok: false as const, retryable: true, windowClosed: false, code: "503", title: "Unavailable" };
    s.d.fake.next.push(outage, outage, outage);
    const eventId = await s.receive("Bonjour");
    await expect(run(s.d, eventId, 0, 3)).rejects.toBeInstanceOf(RetryableError);
    expect((await s.conversation()).messages.at(-1)).toMatchObject({ status: "pending", text: "Bonjour !" });
    await expect(run(s.d, eventId, 1, 3)).rejects.toBeInstanceOf(RetryableError);
    expect(await run(s.d, eventId, 2, 3)).toBe("skipped");

    expect(s.d.fake.sent.map((r) => r.content)).toEqual(Array(3).fill({ kind: "text", text: "Bonjour !" }));
    expect((await db.doc(`webhookEvents/${eventId}`).get()).get("status")).toBe("dead");
    const dead = await db.collection("deadLetters").where("payload.eventId", "==", eventId).get();
    expect(dead.docs[0]?.data()).toMatchObject({
      queue: "processInbound",
      attempts: 3,
      payload: { businessId: s.businessId },
    });
    expect(JSON.stringify(dead.docs[0]?.data())).not.toContain(PHONE);
    const letter = dead.docs[0]?.data() as { createdAt: Timestamp; expireAt: Timestamp };
    expect(letter.expireAt.toMillis() - letter.createdAt.toMillis()).toBe(30 * 24 * 3600 * 1000);
    expect((await s.conversation()).conv).toMatchObject({ needsAttention: true, handoffReason: "error" });
  });

  it("flags the conversation when the provider refuses the send", async () => {
    const s = await setup();
    s.d.setLlm(new ScriptedProvider([{ stop: "end", content: [{ type: "text", text: "Bonjour !" }] }]));
    s.d.fake.next.push({ ok: false, retryable: false, windowClosed: false, code: "131026", title: "Undeliverable" });
    expect(await run(s.d, await s.receive("Bonjour"))).toBe("replied");
    const { conv, messages } = await s.conversation();
    expect(conv).toMatchObject({ needsAttention: true, handoffReason: "error" });
    expect(messages.at(-1)).toMatchObject({ status: "failed", error: { code: "131026" } });
  });
});

describe("delivery statuses", () => {
  it("only moves statuses forward and flags failures", async () => {
    const s = await setup();
    s.d.setLlm(new ScriptedProvider([{ stop: "end", content: [{ type: "text", text: "Bonjour !" }] }]));
    s.d.fake.next.push({ ok: true, providerMessageId: "wamid.OUT-A" });
    await run(s.d, await s.receive("Bonjour"));
    const status = async () => (await s.conversation()).messages.at(-1)?.status;

    await post(s.d, inboundPayload(s.phoneNumberId, [], [{ id: "wamid.OUT-A", status: "read" }]));
    expect(await status()).toBe("read");
    await post(s.d, inboundPayload(s.phoneNumberId, [], [{ id: "wamid.OUT-A", status: "delivered" }]));
    expect(await status()).toBe("read");
    await post(s.d, inboundPayload(s.phoneNumberId, [], [{ id: "wamid.unknown", status: "delivered" }]));

    const t = await setup();
    t.d.setLlm(new ScriptedProvider([{ stop: "end", content: [{ type: "text", text: "Bonjour !" }] }]));
    t.d.fake.next.push({ ok: true, providerMessageId: "wamid.OUT-B" });
    await run(t.d, await t.receive("Bonjour"));
    await post(t.d, inboundPayload(t.phoneNumberId, [], [{ id: "wamid.OUT-B", status: "failed", code: 131049 }]));
    const { conv, messages } = await t.conversation();
    expect(messages.at(-1)).toMatchObject({ status: "failed", error: { code: "131049" } });
    expect(conv).toMatchObject({ needsAttention: true, handoffReason: "error" });
  });
});

describe("agent tool scoping", () => {
  it("never acts on another client's appointment", async () => {
    const s = await setup();
    const other = await book(s.owner, s, "2026-12-07T10:00", "+21698000000");
    await run(s.d, await s.receive("Bonjour"));
    const { id, conv } = await s.conversation();
    const business = await loadBusiness(s.p);
    const ctx = { ...s.d, actor: { type: "ai" as const }, correlationId: "t", log: silent };
    const tools = agentTools(ctx, {
      businessId: s.businessId,
      conversationId: id,
      business,
      view: await businessView(s.p, business, NOW),
      conversation: { ...conv, clientId: "someone-else" },
    });
    expect(await tools.cancel_booking({ appointment_id: other.appointmentId })).toEqual({
      ok: false,
      error: "not_found",
    });
    expect(await tools.request_deposit({ appointment_id: other.appointmentId })).toEqual({
      ok: false,
      error: "not_found",
    });
    expect((await s.p.appointments.doc(other.appointmentId).get()).get("status")).toBe("confirmed");
    expect(await tools.check_availability({ service_id: "missing", date: "2026-12-07", staff_id: null })).toEqual({
      ok: false,
      error: "not_found",
    });
  });
});

describe("inbox commands", () => {
  it("lets members reply inside the 24-hour window and takes the conversation over", async () => {
    const s = await setup();
    await run(s.d, await s.receive("Bonjour"));
    const { id } = await s.conversation();
    const staff = await addStaffMember(s.businessId);
    const { messageId } = await call<{ messageId: string }>(
      staff,
      { type: "conversation.reply", businessId: s.businessId, conversationId: id, text: "Bonjour, ici Amel" },
      s.d,
    );
    const { conv, messages } = await s.conversation();
    expect(conv).toMatchObject({
      mode: "human",
      needsAttention: false,
      unreadCount: 0,
      lastMessagePreview: "Bonjour, ici Amel",
    });
    expect(messages.find((m) => m.id === messageId)).toMatchObject({
      sender: { type: "member", uid: staff.uid },
      status: "sent",
    });
    expect(s.d.fake.sent.at(-1)).toMatchObject({ to: PHONE, content: { kind: "text", text: "Bonjour, ici Amel" } });

    const outsider = await newUser();
    await expectError(
      call(outsider, { type: "conversation.reply", businessId: s.businessId, conversationId: id, text: "x" }, s.d),
      "permission-denied",
    );

    s.d.setNow(NOW + 25 * 3_600_000);
    await expectError(
      call(
        staff,
        { type: "conversation.reply", businessId: s.businessId, conversationId: id, text: "Encore là ?" },
        s.d,
      ),
      "failed-precondition",
      "window_closed",
    );
  });

  it("records a reply sent with support access as Rdvia support (ADR-0022)", async () => {
    const s = await setup();
    await run(s.d, await s.receive("Bonjour"));
    const { id } = await s.conversation();
    const admin = await newUser();
    await db.doc(`platformAdmins/${admin.uid}`).set({ email: admin.email, createdAt: Timestamp.now() });
    await auth.setCustomUserClaims(admin.uid, { pa: true });
    const reply = { type: "conversation.reply", businessId: s.businessId, conversationId: id, text: "Bonjour" };
    await expectError(call(admin, reply, s.d), "permission-denied");

    await call(admin, { type: "support.open", businessId: s.businessId }, s.d);
    const { messageId } = await call<{ messageId: string }>(admin, reply, s.d);
    const { messages } = await s.conversation();
    expect(messages.find((m) => m.id === messageId)).toMatchObject({
      sender: { type: "operator", uid: admin.uid },
      status: "sent",
    });
  });

  it("switches modes and clears unread counts", async () => {
    const s = await setup();
    await run(s.d, await s.receive("Bonjour"));
    const { id } = await s.conversation();
    await call(s.owner, { type: "conversation.markRead", businessId: s.businessId, conversationId: id }, s.d);
    expect((await s.conversation()).conv.unreadCount).toBe(0);
    await call(
      s.owner,
      { type: "conversation.setMode", businessId: s.businessId, conversationId: id, mode: "ai" },
      s.d,
    );
    expect((await s.conversation()).conv).toMatchObject({ mode: "ai", needsAttention: false, handoffReason: null });
    await expectError(
      call(
        s.owner,
        { type: "conversation.setMode", businessId: s.businessId, conversationId: "nope", mode: "ai" },
        s.d,
      ),
      "not-found",
    );
  });
});

describe("team invitations", () => {
  it("invites, accepts once, and lets the owner remove the staff member", async () => {
    const s = await setupBusiness();
    const staffUser = await newUser();
    await expectError(
      call(await addStaffMember(s.businessId), { type: "invitation.create", businessId: s.businessId, email: null }),
      "permission-denied",
    );

    const inv = await call<{ invitationId: string; token: string }>(s.owner, {
      type: "invitation.create",
      businessId: s.businessId,
      email: null,
    });
    const stored = (await db.doc(`businesses/${s.businessId}/invitations/${inv.invitationId}`).get()).data();
    expect(JSON.stringify(stored)).not.toContain(inv.token);
    const accept = (token: string, who = staffUser) =>
      call(who, {
        type: "invitation.accept",
        invitation: { businessId: s.businessId, invitationId: inv.invitationId },
        token,
      });

    await expectError(accept("x".repeat(43)), "failed-precondition", "invitation_invalid");
    expect(await accept(inv.token)).toEqual({ businessId: s.businessId });
    expect((await db.doc(`businesses/${s.businessId}/members/${staffUser.uid}`).get()).get("role")).toBe("staff");
    expect((await auth.getUser(staffUser.uid)).customClaims).toEqual({ r: { [s.businessId]: "staff" } });
    await expectError(accept(inv.token, await newUser()), "failed-precondition", "invitation_invalid");

    await expectError(
      call(s.owner, { type: "member.remove", businessId: s.businessId, uid: s.owner.uid }),
      "failed-precondition",
      "cannot_remove_member",
    );
    await call(s.owner, { type: "member.remove", businessId: s.businessId, uid: staffUser.uid });
    expect((await db.doc(`businesses/${s.businessId}/members/${staffUser.uid}`).get()).exists).toBe(false);
    expect((await auth.getUser(staffUser.uid)).customClaims).toEqual({ r: {} });
  });

  it("rejects expired, revoked and other-email invitations with the same error", async () => {
    const s = await setupBusiness();
    const d = makeDeps();
    const user = await newUser();
    const byEmail = await call<{ invitationId: string; token: string }>(
      s.owner,
      { type: "invitation.create", businessId: s.businessId, email: "Someone@Example.test" },
      d,
    );
    await expectError(
      call(
        user,
        {
          type: "invitation.accept",
          invitation: { businessId: s.businessId, invitationId: byEmail.invitationId },
          token: byEmail.token,
        },
        d,
      ),
      "failed-precondition",
      "invitation_invalid",
    );
    const revoked = await call<{ invitationId: string; token: string }>(
      s.owner,
      { type: "invitation.create", businessId: s.businessId, email: null },
      d,
    );
    await call(s.owner, { type: "invitation.revoke", businessId: s.businessId, invitationId: revoked.invitationId }, d);
    await expectError(
      call(
        user,
        {
          type: "invitation.accept",
          invitation: { businessId: s.businessId, invitationId: revoked.invitationId },
          token: revoked.token,
        },
        d,
      ),
      "failed-precondition",
      "invitation_invalid",
    );
    const old = await call<{ invitationId: string; token: string }>(
      s.owner,
      { type: "invitation.create", businessId: s.businessId, email: null },
      d,
    );
    d.setNow(NOW + 8 * 86_400_000);
    await expectError(
      call(
        user,
        {
          type: "invitation.accept",
          invitation: { businessId: s.businessId, invitationId: old.invitationId },
          token: old.token,
        },
        d,
      ),
      "failed-precondition",
      "invitation_invalid",
    );
  });
});

describe("client data rights with conversations", () => {
  it("exports and deletes the client's conversations, messages and stored webhook events", async () => {
    const s = await setup();
    const eventId = await s.receive("Bonjour");
    await run(s.d, eventId);
    const { clientId } = await book(s.owner, s, "2026-12-07T09:00", PHONE);
    const { id } = await s.conversation();

    const exported = await call<{ conversations: { id: string; messages: unknown[] }[] }>(
      s.owner,
      { type: "client.export", businessId: s.businessId, clientId },
      s.d,
    );
    expect(exported.conversations).toHaveLength(1);
    expect(exported.conversations[0]).toMatchObject({ id, clientPhone: PHONE });
    expect(exported.conversations[0]?.messages).toHaveLength(2);

    const deleted = await call<{ conversationsDeleted: number }>(
      s.owner,
      { type: "client.delete", businessId: s.businessId, clientId },
      s.d,
    );
    expect(deleted.conversationsDeleted).toBe(1);
    expect((await s.p.conversations.get()).empty).toBe(true);
    expect((await s.p.messages(id).get()).empty).toBe(true);
    expect((await s.p.conversationKeys.get()).empty).toBe(true);
    expect((await db.doc(`webhookEvents/${eventId}`).get()).exists).toBe(false);
  });
});

describe("history", () => {
  it("starts with the client, merges same-side messages and drops failed replies", () => {
    const m = (direction: "in" | "out", text: string | null, extra: Partial<Msg> = {}) =>
      ({ direction, text, providerType: null, status: direction === "in" ? "received" : "sent", ...extra }) as Msg;
    expect(
      toHistory([
        m("out", "template reminder"),
        m("in", "Bonjour"),
        m("in", null, { kind: "unsupported", providerType: "image" }),
        m("out", "failed", { status: "failed" }),
        m("out", "Bonjour !"),
        m("in", "rdv lundi"),
      ]),
    ).toEqual([
      { role: "user", content: [{ type: "text", text: "Bonjour\n[image]" }] },
      { role: "assistant", content: [{ type: "text", text: "Bonjour !" }] },
      { role: "user", content: [{ type: "text", text: "rdv lundi" }] },
    ]);
  });
});
