import { randomUUID } from "node:crypto";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { getFunctions } from "firebase-admin/functions";
import { onCall, onRequest } from "firebase-functions/https";
import { setGlobalOptions } from "firebase-functions/options";
import { defineSecret, defineString } from "firebase-functions/params";
import { onTaskDispatched } from "firebase-functions/tasks";
import { FUNCTIONS_REGION } from "@rdvia/shared";
import type { Deps, InboundTask } from "./deps.js";
import { dispatch } from "./dispatch.js";
import { checkHealth } from "./health.js";
import { createLogger } from "./log.js";
import { INBOUND_QUEUE, processInbound as handleInbound } from "./messaging/inbound.js";
import { handleWhatsAppWebhook } from "./messaging/webhook.js";
import { createChannel, createLlm, type ProviderConfig } from "./providers.js";

setGlobalOptions({ region: FUNCTIONS_REGION, memory: "256MiB", maxInstances: 10 });

// Secrets live in Secret Manager (`firebase functions:secrets:set NAME`); locally in services/functions/.secret.local.
const whatsappAppSecret = defineSecret("WHATSAPP_APP_SECRET");
const whatsappVerifyToken = defineSecret("WHATSAPP_VERIFY_TOKEN");
const whatsappAccessToken = defineSecret("WHATSAPP_ACCESS_TOKEN");
const anthropicApiKey = defineSecret("ANTHROPIC_API_KEY");
// Plain parameters (services/functions/.env.<project>): see .env.example.
const graphVersion = defineString("WHATSAPP_GRAPH_VERSION", { default: "v26.0" });
const graphBaseUrl = defineString("WHATSAPP_GRAPH_BASE_URL", { default: "https://graph.facebook.com" });
const llmProvider = defineString("LLM_PROVIDER", { default: "claude" });
const llmModel = defineString("LLM_MODEL", { default: "" });
const llmEffort = defineString("LLM_EFFORT", { default: "medium" });

initializeApp();
const db = getFirestore();

/** Debounce: a client often sends several short messages; the task of the last one answers them together. */
const INBOUND_DELAY_SECONDS = 2;
const INBOUND_MAX_ATTEMPTS = 5;

/** Read at request time (secret values are only available inside functions that declare them). */
const providerConfig = (): ProviderConfig => ({
  whatsappAccessToken: whatsappAccessToken.value(),
  graphVersion: graphVersion.value(),
  graphBaseUrl: graphBaseUrl.value(),
  llmProvider: llmProvider.value(),
  anthropicApiKey: anthropicApiKey.value(),
  llmModel: llmModel.value(),
  llmEffort: llmEffort.value(),
});

const deps: Deps = {
  db,
  auth: getAuth(),
  now: () => Date.now(),
  newId: () => db.collection("_").doc().id,
  channel: () => createChannel(providerConfig()),
  llm: () => createLlm(providerConfig()),
  enqueueInbound: (task: InboundTask) =>
    getFunctions()
      .taskQueue<InboundTask>(`locations/${FUNCTIONS_REGION}/functions/${INBOUND_QUEUE}`)
      .enqueue(task, { scheduleDelaySeconds: INBOUND_DELAY_SECONDS, dispatchDeadlineSeconds: 300 }),
};

/** Cloud Run revision in production (`K_REVISION`), "local" in the emulator. */
const version = process.env.K_REVISION ?? "local";

/**
 * Command API used by the dashboard: one callable, typed commands (see `@rdvia/shared` → commandSchema).
 * App Check enforcement is switched on when the dashboard ships. Replies from the inbox send WhatsApp messages,
 * so the callable can read the WhatsApp token.
 */
export const api = onCall({ enforceAppCheck: false, secrets: [whatsappAccessToken] }, (request) => {
  const correlationId = randomUUID();
  const caller = request.auth ? { uid: request.auth.uid, email: request.auth.token.email ?? null } : null;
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
 * Answers fast; the work happens in `processInbound`.
 */
export const whatsappWebhook = onRequest(
  { invoker: "public", secrets: [whatsappAppSecret, whatsappVerifyToken], timeoutSeconds: 60 },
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
    secrets: [whatsappAccessToken, anthropicApiKey],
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
