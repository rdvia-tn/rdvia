import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";
import { COLLECTIONS, rateLimitWindow, type CommandType, type RateLimitRecord } from "@rdvia/shared";
import type { Deps } from "./deps.js";
import type { Logger } from "./log.js";

/** Counters outlive their window by this much, then TTL deletes them. */
const COUNTER_MARGIN_MS = 60 * 60 * 1000;

/**
 * Fixed-window, per-user limit on `api` commands (ADR-0013). One counter document per user, bucket and window,
 * read and incremented in a transaction so concurrent calls cannot both take the last slot. Throws
 * `resource-exhausted` (and logs "rate limited", counted by the `rdvia/rate_limited` metric) once the budget is
 * spent; the caller retries in the next window.
 */
export async function enforceRateLimit(deps: Deps, log: Logger, uid: string, command: CommandType): Promise<void> {
  const w = rateLimitWindow(deps.rateLimits, uid, command, deps.now());
  const ref = deps.db.collection(COLLECTIONS.rateLimits).doc(w.docId);
  const allowed = await deps.db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const count = snap.exists ? ((snap.get("count") as number | undefined) ?? 0) : 0;
    if (count >= w.limit) return false;
    if (snap.exists) {
      tx.update(ref, { count: FieldValue.increment(1) });
    } else {
      const record: RateLimitRecord<Timestamp> = {
        uid,
        bucket: w.bucket,
        count: 1,
        windowStart: Timestamp.fromMillis(w.windowStart),
        expireAt: Timestamp.fromMillis(w.windowEnd + COUNTER_MARGIN_MS),
      };
      tx.create(ref, record);
    }
    return true;
  });
  if (allowed) return;
  log.warn("rate limited", { bucket: w.bucket, limit: w.limit });
  const retryAfterSec = Math.max(1, Math.ceil((w.windowEnd - deps.now()) / 1000));
  throw new HttpsError("resource-exhausted", "Too many requests, try again later", { retryAfterSec });
}
