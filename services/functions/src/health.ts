import type { Deps } from "./deps.js";

export interface HealthReport {
  status: "ok" | "degraded";
  version: string;
  time: string;
  checks: { firestore: { status: "ok" | "error"; latencyMs: number } };
}

/** Liveness + dependency check. Public, returns no tenant data. */
export async function checkHealth(deps: Pick<Deps, "db" | "now">, version: string): Promise<HealthReport> {
  const started = deps.now();
  let firestore: "ok" | "error" = "ok";
  try {
    await deps.db.collection("_health").doc("ping").get();
  } catch {
    firestore = "error";
  }
  return {
    status: firestore === "ok" ? "ok" : "degraded",
    version,
    time: new Date(deps.now()).toISOString(),
    checks: { firestore: { status: firestore, latencyMs: deps.now() - started } },
  };
}
