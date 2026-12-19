import { randomUUID } from "node:crypto";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { getFunctions } from "firebase-admin/functions";
import { onDocumentCreated, onDocumentUpdated } from "firebase-functions/firestore";
import { onCall, onRequest } from "firebase-functions/https";
import { setGlobalOptions } from "firebase-functions/options";
import { defineBoolean, defineInt, defineSecret, defineString } from "firebase-functions/params";
import { onSchedule } from "firebase-functions/scheduler";
import { onTaskDispatched } from "firebase-functions/tasks";
import { DEFAULT_TIMEZONE, FUNCTIONS_REGION, RATE_LIMITS, type AppointmentRecord } from "@rdvia/shared";
import type { Timestamp } from "firebase-admin/firestore";
import type { CallTask, Deps, InboundTask, PaymentTask, PushTask, ReminderTask } from "./deps.js";
import { dispatch } from "./dispatch.js";
import { issueDueInvoices } from "./domain/billing.js";
import { expireHolds } from "./domain/deposits.js";
import { dispatchReminders, REMINDER_QUEUE, sendReminder as handleReminder } from "./domain/reminders.js";
import { checkHealth } from "./health.js";
import { createLogger } from "./log.js";
import { INBOUND_QUEUE, processInbound as handleInbound } from "./messaging/inbound.js";
import { handleWhatsAppWebhook } from "./messaging/webhook.js";
import { handlePaymentWebhook, PAYMENT_QUEUE, processPayment as handlePayment } from "./payments/pipeline.js";
import type { ConversationDoc } from "./messaging/conversations.js";
import { createChannel, createLlm, createPayments, createPush, createRecordings } from "./providers.js";
import { onAppointmentCreated, onConversationUpdated } from "./push/events.js";
import { checkPushReceipts, PUSH_QUEUE, sendPush as handlePush } from "./push/send.js";
import { handleVoiceAgent } from "./voice/agent.js";
import { CALL_MAX_ATTEMPTS, CALL_QUEUE, forwardCall as handleCallTask } from "./voice/calls.js";
import { httpVoiceWorker } from "./voice/worker.js";

setGlobalOptions({ region: FUNCTIONS_REGION, memory: "256MiB", maxInstances: 10 });

// Secrets live in Secret Manager (`firebase functions:secrets:set NAME`); locally in services/functions/.secret.local.
const whatsappAppSecret = defineSecret("WHATSAPP_APP_SECRET");
const whatsappVerifyToken = defineSecret("WHATSAPP_VERIFY_TOKEN");
const whatsappAccessToken = defineSecret("WHATSAPP_ACCESS_TOKEN");
const anthropicApiKey = defineSecret("ANTHROPIC_API_KEY");
const flouciPublicKey = defineSecret("FLOUCI_PUBLIC_KEY");
const flouciPrivateKey = defineSecret("FLOUCI_PRIVATE_KEY");
/** Signs requests between the functions and the voice worker, both ways (ADR-0011). */
const voiceSharedSecret = defineSecret("VOICE_SHARED_SECRET");
/** Expo access token for "enhanced push security" (ADR-0012). */
const expoAccessToken = defineSecret("EXPO_ACCESS_TOKEN");
// Plain parameters (services/functions/.env.<project>): see .env.example.
const graphVersion = defineString("WHATSAPP_GRAPH_VERSION", { default: "v26.0" });
const graphBaseUrl = defineString("WHATSAPP_GRAPH_BASE_URL", { default: "https://graph.facebook.com" });
const llmProvider = defineString("LLM_PROVIDER", { default: "claude" });
const llmModel = defineString("LLM_MODEL", { default: "" });
const llmEffort = defineString("LLM_EFFORT", { default: "medium" });
const flouciBaseUrl = defineString("FLOUCI_BASE_URL", { default: "https://developers.flouci.com" });
const paymentWebhookUrl = defineString("PAYMENT_WEBHOOK_URL", { default: "" });
const paymentSuccessUrl = defineString("PAYMENT_SUCCESS_URL", { default: "" });
const paymentFailUrl = defineString("PAYMENT_FAIL_URL", { default: "" });
const reminderTemplate = defineString("REMINDER_TEMPLATE", { default: "appointment_reminder" });
/** Reject `api` calls without a valid App Check token. Off until the dashboard sends tokens (see its .env.example). */
const appCheckEnforce = defineBoolean("APPCHECK_ENFORCE", { default: false });
/** Base URL of the voice worker (`https://voice.example.com`); empty: WhatsApp calls are rejected. */
const voiceWorkerUrl = defineString("VOICE_WORKER_URL", { default: "" });
/** Bucket for call recordings; empty: calls are never recorded. */
const recordingsBucket = defineString("RECORDINGS_BUCKET", { default: "" });
/** Expo Push Service base URL; the emulators point it at the local mock. */
const expoPushBaseUrl = defineString("EXPO_PUSH_BASE_URL", { default: "https://exp.host/--/api/v2/push" });
/** Warm instances of `voiceAgent` (each call turn waits on it). Costs money when above 0. */
const voiceMinInstances = defineInt("VOICE_MIN_INSTANCES", { default: 0 });

initializeApp();
const db = getFirestore();

/** Debounce: a client often sends several short messages; the task of the last one answers them together. */
const INBOUND_DELAY_SECONDS = 2;
const INBOUND_MAX_ATTEMPTS = 5;
const REMINDER_MAX_ATTEMPTS = 5;
const PAYMENT_MAX_ATTEMPTS = 8;
const PUSH_MAX_ATTEMPTS = 5;

const queue = <T>(name: string) => getFunctions().taskQueue<T>(`locations/${FUNCTIONS_REGION}/functions/${name}`);

/** A task id that already exists means the task was queued before: enqueueing is idempotent by id. */
const alreadyQueued = (err: unknown) =>
  typeof err === "object" && err !== null && "code" in err && String(err.code).includes("task-already-exists");

// Read at request time, and only the secrets a provider needs: secret values are only available inside
// functions that declare them.
const deps: Deps = {
  db,
  auth: getAuth(),
  now: () => Date.now(),
  newId: () => db.collection("_").doc().id,
  channel: () =>
    createChannel({
      whatsappAccessToken: whatsappAccessToken.value(),
      graphVersion: graphVersion.value(),
      graphBaseUrl: graphBaseUrl.value(),
    }),
  llm: () =>
    createLlm({
      llmProvider: llmProvider.value(),
      anthropicApiKey: anthropicApiKey.value(),
      llmModel: llmModel.value(),
      llmEffort: llmEffort.value(),
    }),
  payments: () =>
    createPayments({
      flouciPublicKey: flouciPublicKey.value(),
      flouciPrivateKey: flouciPrivateKey.value(),
      flouciBaseUrl: flouciBaseUrl.value(),
    }),
  enqueueInbound: (task: InboundTask) =>
    queue<InboundTask>(INBOUND_QUEUE).enqueue(task, {
      scheduleDelaySeconds: INBOUND_DELAY_SECONDS,
      dispatchDeadlineSeconds: 300,
    }),
  enqueueReminder: async (task: ReminderTask, at: number, id: string) => {
    try {
      await queue<ReminderTask>(REMINDER_QUEUE).enqueue(task, {
        scheduleTime: new Date(at),
        dispatchDeadlineSeconds: 120,
        id,
      });
    } catch (err) {
      if (!alreadyQueued(err)) throw err;
    }
  },
  enqueuePayment: (task: PaymentTask) =>
    queue<PaymentTask>(PAYMENT_QUEUE).enqueue(task, { dispatchDeadlineSeconds: 120 }),
  config: () => ({
    paymentWebhookUrl: paymentWebhookUrl.value(),
    paymentSuccessUrl: paymentSuccessUrl.value(),
    paymentFailUrl: paymentFailUrl.value(),
    reminderTemplate: reminderTemplate.value(),
  }),
  // Meta gives 30 to 60 seconds to answer a call: the task must not outlive that.
  enqueueCall: (task: CallTask) => queue<CallTask>(CALL_QUEUE).enqueue(task, { dispatchDeadlineSeconds: 30 }),
  voiceWorker: () =>
    voiceWorkerUrl.value()
      ? httpVoiceWorker({ baseUrl: voiceWorkerUrl.value(), secret: voiceSharedSecret.value(), now: () => Date.now() })
      : null,
  recordings: () => createRecordings(recordingsBucket.value()),
  push: () => createPush({ expoAccessToken: expoAccessToken.value(), expoPushBaseUrl: expoPushBaseUrl.value() }),
  enqueuePush: async (task: PushTask) => {
    try {
      await queue<PushTask>(PUSH_QUEUE).enqueue(task, { dispatchDeadlineSeconds: 120, id: task.pushId });
    } catch (err) {
      if (!alreadyQueued(err)) throw err;
    }
  },
  rateLimits: RATE_LIMITS,
};

/** Cloud Run revision in production (`K_REVISION`), "local" in the emulator. */
const version = process.env.K_REVISION ?? "local";

/**
 * Command API used by the dashboard: one callable, typed commands (see `@rdvia/shared` → commandSchema).
 * App Check enforcement is switched on when the dashboard ships. Replies from the inbox send WhatsApp messages,
 * so the callable can read the WhatsApp token.
 */
export const api = onCall({ enforceAppCheck: appCheckEnforce, secrets: [whatsappAccessToken] }, (request) => {
  const correlationId = randomUUID();
  const caller = request.auth
    ? { uid: request.auth.uid, email: request.auth.token.email ?? null, authTime: request.auth.token.auth_time }
    : null;
  return dispatch(deps, caller, request.data, correlationId);
});

/** GET /health: 200 when Firestore answers, 503 otherwise. */
export const health = onRequest({ invoker: "public" }, async (req, res) => {
  if (req.method !== "GET") {
    res.status(405).send("Method Not Allowed");
    return;
  }
  const report = await checkHealth(deps, version);
  if (report.status !== "ok") createLogger({ correlationId: randomUUID() }).error("health degraded", { version });
  res
    .status(report.status === "ok" ? 200 : 503)
    .set("Cache-Control", "no-store")
    .json(report);
});

/**
 * WhatsApp Cloud API webhook (callback URL in the Meta app). Public: Meta signs every POST with the app secret.
 * Answers fast with Firestore writes only: messages are handled in `processInbound`, call events in `forwardCall`.
 */
export const whatsappWebhook = onRequest(
  {
    invoker: "public",
    secrets: [whatsappAppSecret, whatsappVerifyToken],
    timeoutSeconds: 60,
  },
  async (req, res) => {
    const correlationId = randomUUID();
    const log = createLogger({ correlationId });
    try {
      const out = await handleWhatsAppWebhook(
        deps,
        { method: req.method, query: req.query, rawBody: req.rawBody, headers: req.headers },
        { appSecret: whatsappAppSecret.value(), verifyToken: whatsappVerifyToken.value() },
        log,
        correlationId,
      );
      res.status(out.status).set("Content-Type", "text/plain").send(out.body);
    } catch (err) {
      log.error("webhook failed", { error: err instanceof Error ? err.message : String(err) });
      res.status(500).send("Error");
    }
  },
);

/**
 * One inbound WhatsApp message: store, run the agent, reply. Cloud Tasks retries with backoff; the last attempt
 * writes a dead letter (`deadLetters`) and flags the conversation instead of failing silently.
 */
export const processInbound = onTaskDispatched<InboundTask>(
  {
    retryConfig: { maxAttempts: INBOUND_MAX_ATTEMPTS, minBackoffSeconds: 10, maxBackoffSeconds: 300 },
    rateLimits: { maxConcurrentDispatches: 20 },
    timeoutSeconds: 300,
    memory: "512MiB",
    // Flouci keys: the agent's request_deposit tool creates payment links.
    secrets: [whatsappAccessToken, anthropicApiKey, flouciPublicKey, flouciPrivateKey],
  },
  async (req) => {
    const correlationId = randomUUID();
    await handleInbound(
      deps,
      { eventId: req.data.eventId },
      { retryCount: req.retryCount, maxAttempts: INBOUND_MAX_ATTEMPTS },
      correlationId,
      createLogger({ correlationId }),
    );
  },
);

/**
 * One call event for the voice worker (ADR-0011), queued by the webhook: forward a connect (signed with
 * VOICE_SHARED_SECRET) or reject it through the Calls API (WhatsApp token); pass on a hang-up. Two attempts fit
 * Meta's 30 to 60 seconds to answer: worst case about 20 s of worker timeouts and backoff (2 × 8 s + up to 4 s),
 * plus what this budget leaves out: the webhook's own time, Cloud Tasks dispatch latency and cold starts (no
 * minInstances). The last attempt rejects the call and writes a dead letter. Not measured yet on staging (#37).
 */
export const forwardCall = onTaskDispatched<CallTask>(
  {
    retryConfig: { maxAttempts: CALL_MAX_ATTEMPTS, minBackoffSeconds: 1, maxBackoffSeconds: 4 },
    rateLimits: { maxConcurrentDispatches: 20 },
    timeoutSeconds: 30,
    secrets: [voiceSharedSecret, whatsappAccessToken],
  },
  async (req) => {
    const correlationId = randomUUID();
    await handleCallTask(
      deps,
      req.data,
      { retryCount: req.retryCount, maxAttempts: CALL_MAX_ATTEMPTS },
      correlationId,
      createLogger({ correlationId }),
    );
  },
);

/**
 * Internal endpoint of the voice worker (ADR-0011): call session, one agent turn per caller utterance, call end.
 * Public invoker like the webhooks; every request must carry an HMAC signature made with VOICE_SHARED_SECRET.
 */
export const voiceAgent = onRequest(
  {
    invoker: "public",
    // Same secrets as processInbound: the agent's tools send messages and create payment links.
    secrets: [voiceSharedSecret, whatsappAccessToken, anthropicApiKey, flouciPublicKey, flouciPrivateKey],
    timeoutSeconds: 120,
    memory: "512MiB",
    minInstances: voiceMinInstances,
  },
  async (req, res) => {
    const correlationId = randomUUID();
    const log = createLogger({ correlationId });
    try {
      const out = await handleVoiceAgent(
        deps,
        { method: req.method, rawBody: req.rawBody, headers: req.headers },
        voiceSharedSecret.value(),
        log,
        correlationId,
      );
      res.status(out.status).set("Cache-Control", "no-store").json(out.body);
    } catch (err) {
      log.error("voice call failed", { error: err instanceof Error ? err.message : String(err) });
      res.status(500).json({ error: "internal" });
    }
  },
);

/**
 * Flouci payment webhook (`webhook` URL given with each payment, PAYMENT_WEBHOOK_URL). Public: Flouci signs every
 * call with the app's private key. Stores the event once and answers; `processPayment` does the work.
 */
export const flouciWebhook = onRequest(
  { invoker: "public", secrets: [flouciPrivateKey], timeoutSeconds: 30 },
  async (req, res) => {
    const correlationId = randomUUID();
    const log = createLogger({ correlationId });
    try {
      const out = await handlePaymentWebhook(
        deps,
        { method: req.method, rawBody: req.rawBody, headers: req.headers },
        flouciPrivateKey.value(),
        log,
      );
      res.status(out.status).set("Content-Type", "text/plain").send(out.body);
    } catch (err) {
      log.error("payment webhook failed", { error: err instanceof Error ? err.message : String(err) });
      res.status(500).send("Error");
    }
  },
);

/** One gateway event: verify the payment with Flouci, then confirm the booking (or record the failure). */
export const processPayment = onTaskDispatched<PaymentTask>(
  {
    retryConfig: { maxAttempts: PAYMENT_MAX_ATTEMPTS, minBackoffSeconds: 30, maxBackoffSeconds: 900 },
    rateLimits: { maxConcurrentDispatches: 10 },
    timeoutSeconds: 120,
    secrets: [flouciPublicKey, flouciPrivateKey, whatsappAccessToken],
  },
  async (req) => {
    const correlationId = randomUUID();
    await handlePayment(
      deps,
      { eventId: req.data.eventId },
      { retryCount: req.retryCount, maxAttempts: PAYMENT_MAX_ATTEMPTS },
      correlationId,
      createLogger({ correlationId }),
    );
  },
);

/** One appointment reminder, as an approved WhatsApp template (queued by `sweep` close to its due time). */
export const sendReminder = onTaskDispatched<ReminderTask>(
  {
    retryConfig: { maxAttempts: REMINDER_MAX_ATTEMPTS, minBackoffSeconds: 30, maxBackoffSeconds: 300 },
    rateLimits: { maxConcurrentDispatches: 20 },
    timeoutSeconds: 60,
    secrets: [whatsappAccessToken],
  },
  async (req) => {
    const correlationId = randomUUID();
    await handleReminder(
      deps,
      { businessId: req.data.businessId, reminderId: req.data.reminderId, dueAt: req.data.dueAt },
      { retryCount: req.retryCount, maxAttempts: REMINDER_MAX_ATTEMPTS },
      correlationId,
      createLogger({ correlationId }),
    );
  },
);

/**
 * Every 5 minutes (one Cloud Scheduler job): queue the reminders due soon, release deposit holds that ran out and
 * issue the subscription invoices that are due (ADR-0015).
 * Each part is idempotent, so an overlapping or retried run does no harm.
 */
export const sweep = onSchedule(
  {
    schedule: "every 5 minutes",
    timeZone: DEFAULT_TIMEZONE,
    timeoutSeconds: 300,
    secrets: [whatsappAccessToken, expoAccessToken],
  },
  async () => {
    const correlationId = randomUUID();
    const log = createLogger({ correlationId });
    await dispatchReminders(deps, log);
    await expireHolds(deps, log, correlationId);
    await issueDueInvoices(deps, log, correlationId);
    await checkPushReceipts(deps, log);
  },
);

/**
 * Push to the team when a conversation starts needing attention (handoff, missed call, payment issue, failed send).
 * Firestore triggers deliver at least once: the push event is stored once per trigger event id (ADR-0012).
 */
export const pushOnAttention = onDocumentUpdated(
  "businesses/{businessId}/conversations/{conversationId}",
  async (event) => {
    const correlationId = randomUUID();
    const log = createLogger({ correlationId });
    try {
      await onConversationUpdated(
        deps,
        { id: event.id, businessId: event.params.businessId, conversationId: event.params.conversationId },
        event.data?.before.data() as ConversationDoc | undefined,
        event.data?.after.data() as ConversationDoc | undefined,
        log,
      );
    } catch (err) {
      log.error("push queue failed", { error: err instanceof Error ? err.message : String(err) });
    }
  },
);

/** Push to the team when the assistant books an appointment. */
export const pushOnBooking = onDocumentCreated(
  "businesses/{businessId}/appointments/{appointmentId}",
  async (event) => {
    const correlationId = randomUUID();
    const log = createLogger({ correlationId });
    try {
      await onAppointmentCreated(
        deps,
        { id: event.id, businessId: event.params.businessId, appointmentId: event.params.appointmentId },
        event.data?.data() as AppointmentRecord<Timestamp> | undefined,
        log,
      );
    } catch (err) {
      log.error("push queue failed", { error: err instanceof Error ? err.message : String(err) });
    }
  },
);

/** One push event to the team's devices through the Expo Push Service. */
export const sendPush = onTaskDispatched<PushTask>(
  {
    retryConfig: { maxAttempts: PUSH_MAX_ATTEMPTS, minBackoffSeconds: 10, maxBackoffSeconds: 300 },
    rateLimits: { maxConcurrentDispatches: 10 },
    timeoutSeconds: 60,
    secrets: [expoAccessToken],
  },
  async (req) => {
    const correlationId = randomUUID();
    await handlePush(
      deps,
      { pushId: req.data.pushId },
      { retryCount: req.retryCount, maxAttempts: PUSH_MAX_ATTEMPTS },
      correlationId,
      createLogger({ correlationId }),
    );
  },
);
