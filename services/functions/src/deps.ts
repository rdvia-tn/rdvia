import type { Auth } from "firebase-admin/auth";
import type { Firestore } from "firebase-admin/firestore";
import type { LlmProvider } from "@rdvia/agent";
import type { ChannelProvider } from "@rdvia/channels";
import type { PaymentProvider } from "@rdvia/payments";
import type { Logger } from "./log.js";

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
}

export interface Caller {
  uid: string;
  email: string | null;
}

export type Actor = { type: "member"; uid: string } | { type: "ai" } | { type: "system" };

/** Context for domain functions shared by the command API, the agent tools and the webhook pipeline. */
export interface DomainCtx extends Deps {
  actor: Actor;
  correlationId: string;
  log: Logger;
}

/** Context of a command from a signed-in member. */
export interface Ctx extends DomainCtx {
  caller: Caller;
}
