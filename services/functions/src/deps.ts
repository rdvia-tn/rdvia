import type { Auth } from "firebase-admin/auth";
import type { Firestore } from "firebase-admin/firestore";
import type { LlmProvider } from "@rdvia/agent";
import type { ChannelProvider } from "@rdvia/channels";
import type { Logger } from "./log.js";

/** Payload of the `processInbound` task: ids only, never message content. */
export interface InboundTask {
  eventId: string;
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
