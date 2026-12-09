import { Timestamp } from "firebase-admin/firestore";
import { DEAD_LETTER_RETENTION_DAYS, daysFrom, type DeadLetterRecord } from "@rdvia/shared";
import type { DomainCtx } from "./deps.js";
import { globalPaths } from "./paths.js";

/** Where a task stands in its retries. */
export interface TaskAttempt {
  /** Retries so far (0 on the first attempt). */
  retryCount: number;
  maxAttempts: number;
}

export const isLastAttempt = (a: TaskAttempt): boolean => a.retryCount + 1 >= a.maxAttempts;

/** A retryable failure (provider outage, rate limit): the task queue retries with backoff. */
export class RetryableError extends Error {
  override name = "RetryableError";
}

/**
 * The dead-letter record of a task that failed on its last allowed attempt, logged as "dead letter" with its
 * queue (counted by the `rdvia/dead_letters` metric, which alerts). Payload holds ids only.
 */
export function deadLetterRecord(
  ctx: DomainCtx,
  queue: string,
  payload: Record<string, string>,
  error: string,
  attempt: TaskAttempt,
): DeadLetterRecord<Timestamp> {
  const now = ctx.now();
  ctx.log.error("dead letter", { queue, attempts: attempt.retryCount + 1 });
  return {
    queue,
    payload,
    // Error messages from our code and SDKs carry no message bodies; keep them short anyway.
    error: error.slice(0, 500),
    attempts: attempt.retryCount + 1,
    correlationId: ctx.correlationId,
    createdAt: Timestamp.fromMillis(now),
    expireAt: Timestamp.fromMillis(daysFrom(now, DEAD_LETTER_RETENTION_DAYS)),
  };
}

/** Record a task that failed on its last allowed attempt. */
export async function writeDeadLetter(
  ctx: DomainCtx,
  queue: string,
  payload: Record<string, string>,
  error: string,
  attempt: TaskAttempt,
): Promise<void> {
  const record = deadLetterRecord(ctx, queue, payload, error, attempt);
  await globalPaths(ctx.db).deadLetters.doc(ctx.newId()).create(record);
}

export const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));
