import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";
import { COLLECTIONS, rateLimitWindow, type CommandType, type RateLimitRecord } from "@rdvia/shared";
import type { Deps } from "./deps.js";
import type { Logger } from "./log.js";

/** Counters outlive their window by this much, then TTL deletes them. */
const COUNTER_MARGIN_MS = 60 * 60 * 1000;

/**
 * Fixed-window, per-user limit on `api` commands (ADR-0013). One counter document per user, bucket and window.
 * Every call adds one to it in a single atomic write, then reads it back: the call passes while the counter is
 * within the budget. A call always reads at least its own place in the window, so concurrent calls cannot both take
 * the last slot. Throws `resource-exhausted` (and logs "rate limited", counted by the `rdvia/rate_limited` metric)
 * once the budget is spent; the caller retries in the next window.
 *
 * Not a read-then-write transaction: a transaction locks the document it reads, so a page that sends a few commands
 * at once had them wait on each other's lock for seconds
 * (https://firebase.google.com/docs/firestore/transaction-data-contention).
 */
export async function enforceRateLimit(deps: Deps, log: Logger, uid: string, command: CommandType): Promise<void> {
  const w = rateLimitWindow(deps.rateLimits, uid, command, deps.now());
  const ref = deps.db.collection(COLLECTIONS.rateLimits).doc(w.docId);
  const window: Omit<RateLimitRecord<Timestamp>, "count"> = {
    uid,
    bucket: w.bucket,
    windowStart: Timestamp.fromMillis(w.windowStart),
    expireAt: Timestamp.fromMillis(w.windowEnd + COUNTER_MARGIN_MS),
  };
  await ref.set({ ...window, count: FieldValue.increment(1) }, { merge: true });
  const count = ((await ref.get()).get("count") as number | undefined) ?? 0;
  if (count <= w.limit) return;
  log.warn("rate limited", { bucket: w.bucket, limit: w.limit });
  const retryAfterSec = Math.max(1, Math.ceil((w.windowEnd - deps.now()) / 1000));
  throw new HttpsError("resource-exhausted", "Too many requests, try again later", { retryAfterSec });
}
