import type { Auth } from "firebase-admin/auth";
import type { Firestore } from "firebase-admin/firestore";
import type { Logger } from "./log.js";

/** External dependencies, injected so handlers are testable against the emulators with a fixed clock. */
export interface Deps {
  db: Firestore;
  auth: Auth;
  now: () => number;
  newId: () => string;
}

export interface Caller {
  uid: string;
  email: string | null;
}

export interface Ctx extends Deps {
  caller: Caller;
  correlationId: string;
  log: Logger;
}
