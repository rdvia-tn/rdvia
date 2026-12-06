import { randomUUID } from "node:crypto";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { onCall, onRequest } from "firebase-functions/https";
import { setGlobalOptions } from "firebase-functions/options";
import { FUNCTIONS_REGION } from "@rdvia/shared";
import type { Deps } from "./deps.js";
import { dispatch } from "./dispatch.js";
import { checkHealth } from "./health.js";
import { createLogger } from "./log.js";

setGlobalOptions({ region: FUNCTIONS_REGION, memory: "256MiB", maxInstances: 10 });

initializeApp();
const db = getFirestore();
const deps: Deps = { db, auth: getAuth(), now: () => Date.now(), newId: () => db.collection("_").doc().id };

/** Cloud Run revision in production (`K_REVISION`), "local" in the emulator. */
const version = process.env.K_REVISION ?? "local";

/**
 * Command API used by the dashboard (and later the agent): one callable, typed commands (see
 * `@rdvia/shared` → commandSchema). App Check enforcement is switched on when the dashboard ships.
 */
export const api = onCall({ enforceAppCheck: false }, (request) => {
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
