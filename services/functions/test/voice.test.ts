// Integration tests for WhatsApp calls (ADR-0011): call webhooks, the voiceAgent endpoint used by the voice worker,
// recordings and client rights, against the emulators with fake channel, worker, bucket and scripted LLM.
import { randomUUID } from "node:crypto";
import { Timestamp } from "firebase-admin/firestore";
import { describe, expect, it } from "vitest";
import { ScriptedProvider } from "@rdvia/agent";
import { signPayload } from "@rdvia/channels";
import type { CallRecord, ConversationRecord, MessageRecord } from "@rdvia/shared";
import { book } from "../src/domain/booking.js";
import { handleWhatsAppWebhook } from "../src/messaging/webhook.js";
import { paths, globalPaths } from "../src/paths.js";
import { signVoiceRequest } from "../src/voice/auth.js";
import { handleVoiceAgent, VOICE_AGENT_PATH } from "../src/voice/agent.js";
import { CALL_MAX_ATTEMPTS, CALL_QUEUE, callDocId, forwardCall } from "../src/voice/calls.js";
import {
  addStaffMember,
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
  type TestDeps,
} from "./helpers.js";

const APP_SECRET = "test-app-secret";
const VOICE_SECRET = "test-voice-secret";
/** The worker re-signs each retry at least a second later (agent_client backoff), so a retry is never a replay. */
const RETRY_DELAY_MS = 1000;
const MIN = 60_000;

type Call = CallRecord<Timestamp>;
type Conv = ConversationRecord<Timestamp>;
type Msg = MessageRecord<Timestamp>;

function callPayload(phoneNumberId: string, c: { id: string; event: "connect" | "terminate"; phone: string }) {
  const base = { id: c.id, from: c.phone.slice(1), to: "21670000000", timestamp: String(Math.floor(NOW / 1000)) };
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "waba",
        changes: [
          {
            field: "calls",
            value: {
              messaging_product: "whatsapp",
              metadata: { phone_number_id: phoneNumberId, display_phone_number: "21670000000" },
              contacts: [{ profile: { name: "Sami" }, wa_id: c.phone.slice(1) }],
              calls: [
                c.event === "connect"
                  ? { ...base, event: "connect", session: { sdp_type: "offer", sdp: "v=0\r\n" } }
                  : { ...base, event: "terminate", direction: "USER_INITIATED", status: "COMPLETED", duration: 95 },
              ],
            },
          },
        ],
      },
    ],
  };
}

async function webhook(d: TestDeps, body: unknown) {
  const raw = Buffer.from(JSON.stringify(body));
  const res = await handleWhatsAppWebhook(
    d,
    { method: "POST", query: {}, rawBody: raw, headers: { "x-hub-signature-256": signPayload(raw, APP_SECRET) } },
    { appSecret: APP_SECRET, verifyToken: "v" },
    silent,
    "test",
  );
  expect(res.status).toBe(200);
}

/** Run the queued `forwardCall` tasks as Cloud Tasks would, on the given attempt (first by default). */
async function runCallTasks(d: TestDeps, retryCount = 0) {
  for (const task of d.callTasks.splice(0)) {
    await forwardCall(d, task, { retryCount, maxAttempts: CALL_MAX_ATTEMPTS }, "test", silent);
  }
}

function voice(d: TestDeps, body: unknown, secret = VOICE_SECRET) {
  const raw = Buffer.from(JSON.stringify(body));
  return handleVoiceAgent(
    d,
    {
      method: "POST",
      rawBody: raw,
      headers: { "x-rdvia-signature": signVoiceRequest(secret, VOICE_AGENT_PATH, raw, d.now()) },
    },
    VOICE_SECRET,
    silent,
    "test",
  );
}

/** A linked business with voice on (recording optional) and a caller whose connect was received. */
async function setup(opts: { enabled?: boolean; record?: boolean } = {}) {
  const b = await setupBusiness();
  const phoneNumberId = await linkWhatsApp(b.businessId);
  await call(b.owner, {
    type: "business.setSettings",
    businessId: b.businessId,
    settings: {
      slotStepMin: 15,
      minNoticeMin: 60,
      maxDaysAhead: 60,
      voice: { enabled: opts.enabled ?? true, recordCalls: opts.record ?? false },
    },
  });
  const d = makeDeps();
  const p = paths(db, b.businessId);
  const phone = `+2162${String(Math.floor(Math.random() * 1e7)).padStart(7, "0")}`;
  const providerCallId = `wacid.${randomUUID()}`;
  const callId = callDocId(providerCallId);
  const connectWebhook = () => webhook(d, callPayload(phoneNumberId, { id: providerCallId, event: "connect", phone }));
  const terminateWebhook = () =>
    webhook(d, callPayload(phoneNumberId, { id: providerCallId, event: "terminate", phone }));
  // Webhook, then the forwardCall tasks it queued.
  const connect = async () => {
    await connectWebhook();
    await runCallTasks(d);
  };
  const terminate = async () => {
    await terminateWebhook();
    await runCallTasks(d);
  };
  const callDoc = async () => (await p.calls.doc(callId).get()).data() as Call;
  const conversation = async () => {
    const snap = await p.conversations.get();
    const doc = snap.docs[0];
    if (!doc) throw new Error("no conversation");
    const messages = await p.messages(doc.id).orderBy("createdAt").get();
    return {
      id: doc.id,
      conv: doc.data() as Conv,
      messages: messages.docs.map((m) => ({ id: m.id, ...(m.data() as Msg) })),
    };
  };
  return {
    ...b,
    phoneNumberId,
    d,
    p,
    phone,
    providerCallId,
    callId,
    connectWebhook,
    terminateWebhook,
    connect,
    terminate,
    callDoc,
    conversation,
  };
}

/** The worker's answering sequence: session, then answered once Meta accepted. */
async function answer(s: { d: TestDeps; callId: string }) {
  expect((await voice(s.d, { action: "session", callId: s.callId })).status).toBe(200);
  expect((await voice(s.d, { action: "answered", callId: s.callId })).status).toBe(200);
}

describe("call webhooks", () => {
  it("forwards a connect to the worker and opens the call without touching the 24-hour window", async () => {
    const s = await setup();
    await s.connect();
    expect(s.d.worker.connects).toEqual([
      { callId: s.callId, providerCallId: s.providerCallId, phoneNumberId: s.phoneNumberId, sdpOffer: "v=0\r\n" },
    ]);
    expect(await s.callDoc()).toMatchObject({ status: "ringing", language: "fr", recorded: false, turns: 0 });
    const index = (await globalPaths(db).voiceCalls.doc(s.callId).get()).data();
    expect(index).toMatchObject({ businessId: s.businessId, providerCallId: s.providerCallId, events: ["connect"] });
    const { conv } = await s.conversation();
    expect(conv).toMatchObject({ clientPhone: s.phone, lastInboundAt: null, mode: "ai" });

    // Meta retries the same delivery: nothing happens twice.
    await s.connect();
    expect(s.d.worker.connects).toHaveLength(1);
  });

  it("rejects the call when voice is off, no worker is configured, or the worker is full", async () => {
    const off = await setup({ enabled: false });
    await off.connect();
    expect(off.d.worker.connects).toHaveLength(0);
    expect(off.d.fake.callActions).toEqual([
      { from: off.phoneNumberId, providerCallId: off.providerCallId, action: "reject" },
    ]);
    expect(await off.callDoc()).toMatchObject({ status: "rejected", rejectReason: "voice_disabled" });
    // Nobody else hears a Cloud API number ring: the team is asked to call back.
    expect((await off.conversation()).conv).toMatchObject({ needsAttention: true, handoffReason: "missed_call" });

    const none = await setup();
    none.d.setVoice({ worker: false });
    await none.connect();
    expect(await none.callDoc()).toMatchObject({ status: "rejected", rejectReason: "no_worker" });

    const full = await setup();
    full.d.worker.outcome = "busy";
    await full.connect();
    expect(full.d.fake.callActions).toHaveLength(1);
    expect(await full.callDoc()).toMatchObject({ status: "rejected", rejectReason: "worker_unavailable" });
  });

  it("rejects the call when the subscription is suspended or the plan has no voice calls (ADR-0015)", async () => {
    const DAY = 86_400_000;
    const unpaid = await setup();
    await db.doc(`businesses/${unpaid.businessId}`).update({
      "subscription.trialEndsAt": Timestamp.fromMillis(unpaid.d.now() - 30 * DAY),
    });
    await unpaid.connect();
    expect(unpaid.d.worker.connects).toHaveLength(0);
    expect(await unpaid.callDoc()).toMatchObject({ status: "rejected", rejectReason: "ai_paused" });

    const starter = await setup();
    await db.doc(`businesses/${starter.businessId}`).update({
      "subscription.plan": "starter",
      "subscription.trialEndsAt": Timestamp.fromMillis(starter.d.now() - DAY),
      "subscription.paidThrough": Timestamp.fromMillis(starter.d.now() + 20 * DAY),
    });
    await starter.connect();
    expect(await starter.callDoc()).toMatchObject({ status: "rejected", rejectReason: "plan_excludes_voice" });
  });

  it("records Meta's terminate: completed after an answer, missed before, and tells the worker", async () => {
    const s = await setup();
    await s.connect();
    await answer(s);
    await s.terminate();
    expect(await s.callDoc()).toMatchObject({ status: "completed", durationSec: 95 });
    expect(s.d.worker.terminates).toHaveLength(1);
    await s.terminate();
    expect(s.d.worker.terminates).toHaveLength(1);

    expect((await s.conversation()).conv).toMatchObject({ needsAttention: false });

    const missed = await setup();
    await missed.connect();
    await missed.terminate();
    expect(await missed.callDoc()).toMatchObject({ status: "missed" });
    expect((await missed.conversation()).conv).toMatchObject({ needsAttention: true, handoffReason: "missed_call" });
  });
});

describe("forwardCall task", () => {
  it("answers Meta without waiting for the worker: the connect is forwarded from a task", async () => {
    const s = await setup();
    await s.connectWebhook();
    expect(s.d.worker.connects).toHaveLength(0);
    expect(s.d.callTasks).toEqual([{ callId: s.callId, event: "connect", sdpOffer: "v=0\r\n" }]);
    expect(await s.callDoc()).toMatchObject({ status: "ringing" });

    await runCallTasks(s.d);
    expect(s.d.worker.connects).toHaveLength(1);
  });

  it("retries a failing worker, then rejects the call and writes a dead letter on the last attempt", async () => {
    const s = await setup();
    s.d.worker.outcome = "failed";
    await s.connectWebhook();
    const [task] = s.d.callTasks;
    if (!task) throw new Error("no task");

    await expect(
      forwardCall(s.d, task, { retryCount: 0, maxAttempts: CALL_MAX_ATTEMPTS }, "test", silent),
    ).rejects.toThrow();
    expect(await s.callDoc()).toMatchObject({ status: "ringing" });
    expect(s.d.fake.callActions).toHaveLength(0);

    await forwardCall(s.d, task, { retryCount: CALL_MAX_ATTEMPTS - 1, maxAttempts: CALL_MAX_ATTEMPTS }, "test", silent);
    expect(s.d.worker.connects).toHaveLength(2);
    expect(s.d.fake.callActions).toEqual([
      { from: s.phoneNumberId, providerCallId: s.providerCallId, action: "reject" },
    ]);
    expect(await s.callDoc()).toMatchObject({ status: "rejected", rejectReason: "worker_unavailable" });
    expect((await s.conversation()).conv).toMatchObject({ needsAttention: true, handoffReason: "missed_call" });
    const dead = await globalPaths(db)
      .deadLetters.where("queue", "==", CALL_QUEUE)
      .where("payload.callId", "==", s.callId)
      .get();
    expect(dead.docs.map((doc) => doc.data().payload as unknown)).toEqual([{ callId: s.callId, event: "connect" }]);
  });

  it("does nothing for a caller who hung up before the task ran, and rejects a call once when run twice", async () => {
    const s = await setup();
    await s.connectWebhook();
    await s.terminateWebhook();
    await runCallTasks(s.d);
    expect(s.d.worker.connects).toHaveLength(0);
    expect(s.d.fake.callActions).toHaveLength(0);
    expect(await s.callDoc()).toMatchObject({ status: "missed" });

    const off = await setup({ enabled: false });
    await off.connectWebhook();
    const queued = [...off.d.callTasks];
    await runCallTasks(off.d);
    off.d.callTasks.push(...queued);
    await runCallTasks(off.d);
    expect(off.d.fake.callActions).toHaveLength(1);
  });

  it("logs a retry on early attempts and 'voice forward failed' only on the last one", async () => {
    const s = await setup();
    s.d.worker.outcome = "failed";
    await s.connectWebhook();
    const [task] = s.d.callTasks;
    if (!task) throw new Error("no task");
    const log = recordingLogger();
    await expect(
      forwardCall(s.d, task, { retryCount: 0, maxAttempts: CALL_MAX_ATTEMPTS }, "test", log),
    ).rejects.toThrow();
    await forwardCall(s.d, task, { retryCount: CALL_MAX_ATTEMPTS - 1, maxAttempts: CALL_MAX_ATTEMPTS }, "test", log);
    expect(log.entries.filter((e) => e.message.startsWith("voice forward")).map((e) => [e.level, e.message])).toEqual([
      ["warn", "voice forward retry"],
      ["error", "voice forward failed"],
    ]);
  });

  it("ignores a task for an unknown call", async () => {
    const d = makeDeps();
    const task = { callId: "nope", event: "connect", sdpOffer: "v=0" } as const;
    await forwardCall(d, task, { retryCount: 0, maxAttempts: CALL_MAX_ATTEMPTS }, "test", silent);
    expect(d.worker.connects).toHaveLength(0);
    expect(d.fake.callActions).toHaveLength(0);
    const dead = await globalPaths(db).deadLetters.where("payload.callId", "==", "nope").get();
    expect(dead.empty).toBe(true);
  });

  it("forwards a connect task delivered twice to the worker both times, without rejecting the call", async () => {
    const s = await setup();
    await s.connectWebhook();
    const queued = [...s.d.callTasks];
    await runCallTasks(s.d);
    s.d.callTasks.push(...queued);
    await runCallTasks(s.d);
    expect(s.d.worker.connects).toHaveLength(2); // the worker accepts a repeated connect for a call it runs
    expect(s.d.fake.callActions).toHaveLength(0);
    expect(await s.callDoc()).toMatchObject({ status: "ringing" });
    expect((await s.conversation()).conv).toMatchObject({ needsAttention: false });
  });

  it("on the last attempt, a failing reject still leaves one dead letter and the call to Meta's terminate", async () => {
    const s = await setup({ enabled: false });
    await s.connectWebhook();
    const [task] = s.d.callTasks;
    if (!task) throw new Error("no task");
    s.d.fake.callAction = () => Promise.reject(new Error("graph down"));
    await expect(
      forwardCall(s.d, task, { retryCount: CALL_MAX_ATTEMPTS - 1, maxAttempts: CALL_MAX_ATTEMPTS }, "test", silent),
    ).rejects.toThrow("graph down");
    const dead = await globalPaths(db)
      .deadLetters.where("queue", "==", CALL_QUEUE)
      .where("payload.callId", "==", s.callId)
      .get();
    expect(dead.size).toBe(1);
    expect(await s.callDoc()).toMatchObject({ status: "ringing" });
    await s.terminateWebhook(); // Meta ends the unanswered call: recorded as missed, team flagged
    expect(await s.callDoc()).toMatchObject({ status: "missed" });
    expect((await s.conversation()).conv).toMatchObject({ needsAttention: true, handoffReason: "missed_call" });
  });

  it("keeps the hang-up when it can't be queued: the terminate fails and Meta's retry records it", async () => {
    const s = await setup();
    await s.connect();
    await answer(s);
    const enqueue = s.d.enqueueCall;
    s.d.enqueueCall = () => Promise.reject(new Error("queue down"));
    const raw = Buffer.from(
      JSON.stringify(callPayload(s.phoneNumberId, { id: s.providerCallId, event: "terminate", phone: s.phone })),
    );
    await expect(
      handleWhatsAppWebhook(
        s.d,
        { method: "POST", query: {}, rawBody: raw, headers: { "x-hub-signature-256": signPayload(raw, APP_SECRET) } },
        { appSecret: APP_SECRET, verifyToken: "v" },
        silent,
        "test",
      ),
    ).rejects.toThrow("queue down");
    expect(await s.callDoc()).toMatchObject({ status: "answered" });

    s.d.enqueueCall = enqueue;
    await s.terminate();
    expect(await s.callDoc()).toMatchObject({ status: "completed" });
    expect(s.d.worker.terminates).toHaveLength(1);
  });

  it("logs the queueing failure and keeps the original error when removing the call fails too", async () => {
    const s = await setup();
    // A db whose batches fail to commit once the enqueue has failed: that is the undo.
    let enqueueFailed = false;
    const flakyDb = new Proxy(s.d.db, {
      get(target, key) {
        if (key === "batch")
          return () => {
            const b = target.batch();
            if (enqueueFailed) b.commit = () => Promise.reject(new Error("firestore down"));
            return b;
          };
        const value: unknown = Reflect.get(target, key, target);
        return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
      },
    });
    const d: TestDeps = {
      ...s.d,
      db: flakyDb,
      enqueueCall: () => {
        enqueueFailed = true;
        return Promise.reject(new Error("queue down"));
      },
    };
    const log = recordingLogger();
    const raw = Buffer.from(
      JSON.stringify(callPayload(s.phoneNumberId, { id: s.providerCallId, event: "connect", phone: s.phone })),
    );
    await expect(
      handleWhatsAppWebhook(
        d,
        { method: "POST", query: {}, rawBody: raw, headers: { "x-hub-signature-256": signPayload(raw, APP_SECRET) } },
        { appSecret: APP_SECRET, verifyToken: "v" },
        log,
        "test",
      ),
    ).rejects.toThrow("queue down");
    expect(log.entries.map((e) => e.message)).toEqual(
      expect.arrayContaining(["call queueing failed", "call queueing undo failed"]),
    );
  });

  it("answers 500 when the task can't be queued, so Meta's retry forwards the call", async () => {
    const s = await setup();
    const enqueue = s.d.enqueueCall;
    s.d.enqueueCall = () => Promise.reject(new Error("queue down"));
    const raw = Buffer.from(
      JSON.stringify(callPayload(s.phoneNumberId, { id: s.providerCallId, event: "connect", phone: s.phone })),
    );
    await expect(
      handleWhatsAppWebhook(
        s.d,
        { method: "POST", query: {}, rawBody: raw, headers: { "x-hub-signature-256": signPayload(raw, APP_SECRET) } },
        { appSecret: APP_SECRET, verifyToken: "v" },
        silent,
        "test",
      ),
    ).rejects.toThrow("queue down");

    s.d.enqueueCall = enqueue;
    await s.connect();
    expect(s.d.worker.connects).toHaveLength(1);
  });
});

describe("voiceAgent endpoint", () => {
  it("rejects unsigned, wrongly signed and unknown-call requests", async () => {
    const s = await setup();
    await s.connect();
    expect((await voice(s.d, { action: "session", callId: s.callId }, "wrong")).status).toBe(401);
    const raw = Buffer.from(JSON.stringify({ action: "session", callId: s.callId }));
    expect(
      (await handleVoiceAgent(s.d, { method: "POST", rawBody: raw, headers: {} }, VOICE_SECRET, silent, "t")).status,
    ).toBe(401);
    expect((await voice(s.d, { action: "session", callId: "a".repeat(64) })).status).toBe(404);
    expect((await voice(s.d, { action: "session", callId: s.callId, businessId: "x" })).status).toBe(400);
  });

  it("rejects a replayed signed request, but accepts the same body signed again a second later", async () => {
    const s = await setup();
    await s.connect();
    const raw = Buffer.from(JSON.stringify({ action: "session", callId: s.callId }));
    const signed = {
      method: "POST",
      rawBody: raw,
      headers: { "x-rdvia-signature": signVoiceRequest(VOICE_SECRET, VOICE_AGENT_PATH, raw, s.d.now()) },
    };
    expect((await handleVoiceAgent(s.d, signed, VOICE_SECRET, silent, "t")).status).toBe(200);
    expect(await handleVoiceAgent(s.d, signed, VOICE_SECRET, silent, "t")).toEqual({
      status: 401,
      body: { error: "replayed" },
    });
    // Verification accepts upper-case hex: changing the case of the same MAC is still a replay.
    const upper = signed.headers["x-rdvia-signature"].replace(
      /v1=(\w+)/,
      (_, mac: string) => `v1=${mac.toUpperCase()}`,
    );
    expect(
      await handleVoiceAgent(s.d, { ...signed, headers: { "x-rdvia-signature": upper } }, VOICE_SECRET, silent, "t"),
    ).toEqual({ status: 401, body: { error: "replayed" } });
    // A worker retry re-signs with a later timestamp: a new signature, so it goes through.
    s.d.setNow(s.d.now() + RETRY_DELAY_MS);
    expect((await voice(s.d, { action: "session", callId: s.callId })).status).toBe(200);
  });

  it("answers the session with speech settings, greeting and recording notice", async () => {
    const s = await setup({ record: true });
    await s.connect();
    const res = await voice(s.d, { action: "session", callId: s.callId });
    expect(res).toMatchObject({
      status: 200,
      body: {
        language: "fr",
        sttLanguage: "fr-FR",
        ttsVoice: "fr-FR-Chirp3-HD-Aoede",
        handoff: false,
        recordingPath: `recordings/${s.businessId}/${s.callId}.wav`,
      },
    });
    expect((res.body as { greeting: string }).greeting).toContain("Cabinet El Menzah");
    expect((res.body as { greeting: string }).greeting).toContain("Cet appel est enregistré");
    // Answered only once the worker reports that Meta accepted its answer.
    expect(await s.callDoc()).toMatchObject({ status: "ringing", recorded: true, answeredAt: null });
    expect(await voice(s.d, { action: "answered", callId: s.callId })).toEqual({ status: 200, body: { ok: true } });
    s.d.setNow(s.d.now() + RETRY_DELAY_MS);
    expect(await voice(s.d, { action: "answered", callId: s.callId })).toEqual({ status: 200, body: { ok: true } });
    expect(await s.callDoc()).toMatchObject({ status: "answered" });
  });

  it("closes a call the worker never answered: rejected on error, missed when the caller hung up", async () => {
    const failed = await setup();
    await failed.connect();
    await voice(failed.d, { action: "session", callId: failed.callId });
    await voice(failed.d, { action: "end", callId: failed.callId, reason: "error", recordingUploaded: false });
    expect(await failed.callDoc()).toMatchObject({ status: "rejected", rejectReason: "worker_unavailable" });
    expect((await failed.conversation()).conv).toMatchObject({ needsAttention: true, handoffReason: "missed_call" });
    expect((await voice(failed.d, { action: "answered", callId: failed.callId })).status).toBe(409);
    await failed.terminate();
    expect(await failed.callDoc()).toMatchObject({ status: "rejected" });

    const gone = await setup();
    await gone.connect();
    await voice(gone.d, { action: "end", callId: gone.callId, reason: "caller_hung_up", recordingUploaded: false });
    expect(await gone.callDoc()).toMatchObject({ status: "missed", endReason: "caller_hung_up" });
  });

  it("runs one agent turn per utterance, stores both sides as voice messages, and replays a retried turn", async () => {
    const s = await setup();
    await s.connect();
    await answer(s);
    const provider = new ScriptedProvider([
      { stop: "end", content: [{ type: "text", text: "Bien sûr, pour quel jour ?" }] },
    ]);
    s.d.setLlm(provider);

    const turn = { action: "turn", callId: s.callId, seq: 1, text: "Bonjour, je voudrais un rendez-vous" };
    expect(await voice(s.d, turn)).toEqual({ status: 200, body: { reply: "Bien sûr, pour quel jour ?", end: false } });
    s.d.setNow(s.d.now() + RETRY_DELAY_MS);
    expect(await voice(s.d, turn)).toEqual({ status: 200, body: { reply: "Bien sûr, pour quel jour ?", end: false } });
    expect(provider.requests).toHaveLength(1);
    expect(provider.requests[0]?.turnContext).toContain("WhatsApp voice call");

    const { conv, messages } = await s.conversation();
    expect(messages.map((m) => [m.direction, m.kind, m.text, m.callId])).toEqual([
      ["in", "voice", "Bonjour, je voudrais un rendez-vous", s.callId],
      ["out", "voice", "Bien sûr, pour quel jour ?", s.callId],
    ]);
    expect(conv).toMatchObject({ lastInboundAt: null, lastMessagePreview: "Bien sûr, pour quel jour ?" });
    expect(await s.callDoc()).toMatchObject({ turns: 1 });
  });

  it("ends the call with the handoff line when the conversation is with the team", async () => {
    const s = await setup();
    await s.connect();
    const { id } = await s.conversation();
    await s.p.conversations.doc(id).update({ mode: "human" });
    const session = await voice(s.d, { action: "session", callId: s.callId });
    expect(session.body).toMatchObject({ handoff: true });
    await voice(s.d, { action: "answered", callId: s.callId });
    s.d.setLlm(new ScriptedProvider([]));
    const res = await voice(s.d, { action: "turn", callId: s.callId, seq: 1, text: "Allô ?" });
    expect(res.body).toMatchObject({ end: true });
    expect((res.body as { reply: string }).reply).toContain("recontactera");
  });

  it("refuses turns before the session and after the call ended", async () => {
    const s = await setup();
    await s.connect();
    expect((await voice(s.d, { action: "turn", callId: s.callId, seq: 1, text: "Allô" })).status).toBe(409);
    await answer(s);
    await s.terminate();
    s.d.setNow(s.d.now() + RETRY_DELAY_MS);
    expect((await voice(s.d, { action: "turn", callId: s.callId, seq: 1, text: "Allô" })).status).toBe(409);
  });

  it("records the end reason and the uploaded recording; flags errors", async () => {
    const s = await setup({ record: true });
    await s.connect();
    await answer(s);
    expect(await voice(s.d, { action: "end", callId: s.callId, reason: "error", recordingUploaded: true })).toEqual({
      status: 200,
      body: { ok: true },
    });
    expect(await s.callDoc()).toMatchObject({
      endReason: "error",
      recordingPath: `recordings/${s.businessId}/${s.callId}.wav`,
    });
    expect((await s.conversation()).conv).toMatchObject({ needsAttention: true, handoffReason: "error" });
  });
});

describe("payment links during a call", () => {
  it("are never in the spoken reply: sent by message when the window is open, else flagged", async () => {
    const s = await setup();
    await s.p.services.doc(s.serviceId).update({ deposit: { type: "fixed", amountMillimes: 20_000 } });
    await s.connect();
    await answer(s);
    // AI booking held for the deposit, as the agent makes it on this call.
    const ctx = { ...s.d, actor: { type: "ai" as const }, correlationId: "t", log: silent };
    const held = await book(ctx, s.businessId, {
      serviceId: s.serviceId,
      staffId: s.staffId,
      start: at("2026-12-07T10:00"),
      reasonCategory: "cleaning",
      client: { name: "Sami", phone: s.phone, preferredLanguage: "fr", consentWhatsapp: true },
      channel: "voice",
      createdBy: { type: "ai" },
      applyClientLimits: true,
    });
    const { id } = await s.conversation();
    await s.p.conversations.doc(id).update({ clientId: held.clientId });
    const deposit = (reply: string) =>
      new ScriptedProvider([
        {
          stop: "tool_calls",
          content: [
            { type: "tool_call", id: "t1", name: "request_deposit", input: { appointment_id: held.appointmentId } },
          ],
        },
        { stop: "end", content: [{ type: "text", text: reply }] },
      ]);
    const toolResult = (p: ScriptedProvider) => JSON.stringify(p.requests[1]?.messages.at(-1)?.content[0]);

    // Window closed (the client never wrote): the link is not sent, the team is asked to send it.
    const closed = deposit("L'équipe vous enverra le lien.");
    s.d.setLlm(closed);
    await voice(s.d, { action: "turn", callId: s.callId, seq: 1, text: "Je paie comment ?" });
    expect(toolResult(closed)).toContain('\\"link_sent\\":false');
    expect(toolResult(closed)).not.toContain("checkout.test");
    expect(s.d.fake.sent).toHaveLength(0);
    expect((await s.conversation()).conv).toMatchObject({
      needsAttention: true,
      handoffReason: "payment_link_not_sent",
    });

    // Window open: the link goes out as a WhatsApp text, still not in the spoken reply.
    await s.p.conversations.doc(id).update({ lastInboundAt: Timestamp.fromMillis(NOW - MIN) });
    const open = deposit("Je vous ai envoyé le lien par message.");
    s.d.setLlm(open);
    await voice(s.d, { action: "turn", callId: s.callId, seq: 2, text: "Envoyez-moi le lien" });
    expect(toolResult(open)).toContain('\\"link_sent\\":true');
    expect(toolResult(open)).not.toContain("checkout.test");
    expect(s.d.fake.sent).toHaveLength(1);
    expect(s.d.fake.sent[0]).toMatchObject({ to: s.phone, content: { kind: "text" } });
    expect(JSON.stringify(s.d.fake.sent[0]?.content)).toContain("https://checkout.test/");
  });
});

describe("recordings", () => {
  async function recordedCall() {
    const s = await setup({ record: true });
    await s.connect();
    await answer(s);
    await voice(s.d, { action: "end", callId: s.callId, reason: "caller_hung_up", recordingUploaded: true });
    const path = `recordings/${s.businessId}/${s.callId}.wav`;
    s.d.recs.objects.add(path);
    return { s, path };
  }

  it("gives owners a short-lived URL, audited; staff cannot", async () => {
    const { s, path } = await recordedCall();
    const res = await call<{ url: string; expiresAt: string }>(
      s.owner,
      { type: "call.recordingUrl", businessId: s.businessId, callId: s.callId },
      s.d,
    );
    expect(res.url).toBe(`https://storage.test/${path}?ttl=300000`);
    const audit = await s.p.auditLog.where("action", "==", "call.recordingUrl").get();
    expect(audit.size).toBe(1);

    const staff = await addStaffMember(s.businessId);
    await expectError(
      call(staff, { type: "call.recordingUrl", businessId: s.businessId, callId: s.callId }, s.d),
      "permission-denied",
    );
    s.d.recs.objects.delete(path);
    await expectError(
      call(s.owner, { type: "call.recordingUrl", businessId: s.businessId, callId: s.callId }, s.d),
      "failed-precondition",
      "recording_unavailable",
    );
  });

  it("are exported and deleted with the client", async () => {
    const { s, path } = await recordedCall();
    s.d.setLlm(new ScriptedProvider([]));
    const { id } = await s.conversation();
    const created = await call<{ clientId: string }>(
      s.owner,
      {
        type: "appointment.create",
        businessId: s.businessId,
        serviceId: s.serviceId,
        staffId: s.staffId,
        startAt: new Date(at("2026-12-07T10:00")).toISOString(),
        reasonCategory: "cleaning",
        client: { name: "Sami", phone: s.phone, preferredLanguage: "fr", consent: { whatsapp: true } },
      },
      s.d,
    );
    await s.p.conversations.doc(id).update({ clientId: created.clientId });

    const exported = await call<{ calls: { id: string }[] }>(
      s.owner,
      { type: "client.export", businessId: s.businessId, clientId: created.clientId },
      s.d,
    );
    expect(exported.calls.map((c) => c.id)).toEqual([s.callId]);

    await call(s.owner, { type: "client.delete", businessId: s.businessId, clientId: created.clientId }, s.d);
    expect(s.d.recs.deleted).toEqual([path]);
    expect((await s.p.calls.doc(s.callId).get()).exists).toBe(false);
    expect((await globalPaths(db).voiceCalls.doc(s.callId).get()).exists).toBe(false);
  });
});
