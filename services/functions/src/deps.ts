import type { Auth } from "firebase-admin/auth";
import type { Firestore } from "firebase-admin/firestore";
import type { LlmProvider } from "@rdvia/agent";
import type { ChannelProvider, PushProvider } from "@rdvia/channels";
import type { PaymentProvider } from "@rdvia/payments";
import type { RateLimitPolicy } from "@rdvia/shared";
import type { Logger } from "./log.js";
import type { VoiceWorker } from "./voice/worker.js";

/** Payload of the `processInbound` task: ids only, never message content. */
export interface InboundTask {
  eventId: string;
}

/** Payload of the `sendReminder` task. `dueAt` (epoch ms) lets a task for a moved reminder recognise itself as stale. */
export interface ReminderTask {
  businessId: string;
  reminderId: string;
  dueAt: number;
}

/** Payload of the `processPayment` task: the stored gateway event. */
export interface PaymentTask {
  eventId: string;
}

/** Payload of the `sendPush` task: the stored push event (ADR-0012). */
export interface PushTask {
  pushId: string;
}

/**
 * Payload of the `forwardCall` task (ADR-0011): a call event for the voice worker, sent after the webhook answered.
 * The SDP offer only travels in the task; it is never stored or logged.
 */
export type CallTask = { callId: string; event: "connect"; sdpOffer: string } | { callId: string; event: "terminate" };

/** Runtime configuration from parameters (read at request time). Empty strings mean "not configured". */
export interface RuntimeConfig {
  /** Public URL of the `flouciWebhook` function, given to Flouci with each payment. */
  paymentWebhookUrl: string;
  /** Pages the client lands on after paying (dashboard `/paid`, `/payment-failed`). */
  paymentSuccessUrl: string;
  paymentFailUrl: string;
  /** Name of the approved WhatsApp reminder template. */
  reminderTemplate: string;
}

/** Cloud Storage bucket holding call recordings (ADR-0011). */
export interface RecordingStore {
  /** V4 signed read URL valid for `ttlMs`, or null when the object does not exist. */
  signedUrl(path: string, ttlMs: number): Promise<string | null>;
  /** Delete one object; missing objects are ignored. */
  delete(path: string): Promise<void>;
}

/**
 * External dependencies, injected so handlers are testable against the emulators with a fixed clock and fake
 * providers. Providers are factories: secrets are only readable at request time.
 */
export interface Deps {
  db: Firestore;
  auth: Auth;
  now: () => number;
  newId: () => string;
  channel: () => ChannelProvider;
  llm: () => LlmProvider;
  enqueueInbound: (task: InboundTask) => Promise<void>;
  payments: () => PaymentProvider;
  /** Enqueue a task to run at `at` (epoch ms). `id` de-duplicates: enqueueing an existing id is a no-op. */
  enqueueReminder: (task: ReminderTask, at: number, id: string) => Promise<void>;
  enqueuePayment: (task: PaymentTask) => Promise<void>;
  config: () => RuntimeConfig;
  /** Enqueue a call event for the voice worker (`forwardCall`). */
  enqueueCall: (task: CallTask) => Promise<void>;
  /** The voice worker, or null when VOICE_WORKER_URL is not set (calls are then rejected). */
  voiceWorker: () => VoiceWorker | null;
  /** Recording bucket, or null when RECORDINGS_BUCKET is not set (calls are then never recorded). */
  recordings: () => RecordingStore | null;
  /** Push notifications to the owner app (Expo Push Service). */
  push: () => PushProvider;
  /** Enqueue a push event. `pushId` de-duplicates: enqueueing an existing id is a no-op. */
  enqueuePush: (task: PushTask) => Promise<void>;
  /** Per-user limits on the `api` callable (RATE_LIMITS in production). */
  rateLimits: RateLimitPolicy;
}

export interface Caller {
  uid: string;
  email: string | null;
  /** When the user last signed in (ID token `auth_time`, epoch seconds). Destructive commands need it recent. */
  authTime?: number;
}

/**
 * `operator`: a Rdvia platform admin running an operator command, or a command of a business they opened with
 * support access (ADR-0022), on a business they are not a member of.
 */
export type Actor =
  { type: "member"; uid: string } | { type: "operator"; uid: string } | { type: "ai" } | { type: "system" };

/** Context for domain functions shared by the command API, the agent tools and the webhook pipeline. */
export interface DomainCtx extends Deps {
  actor: Actor;
  correlationId: string;
  log: Logger;
}

/** Context of a command from a signed-in member, or from a Rdvia operator. */
export interface Ctx extends DomainCtx {
  caller: Caller;
}

/** The person behind a dashboard command, for records that keep who did it (appointments, messages). */
export function callerActor(ctx: Ctx): { type: "member" | "operator"; uid: string } {
  return { type: ctx.actor.type === "operator" ? "operator" : "member", uid: ctx.caller.uid };
}
