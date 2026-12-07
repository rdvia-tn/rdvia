import { Timestamp } from "firebase-admin/firestore";
import type { DeadLetterRecord } from "@rdvia/shared";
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

/** Record a task that failed on its last allowed attempt. Payload holds ids only. */
export async function writeDeadLetter(
  ctx: DomainCtx,
  queue: string,
  payload: Record<string, string>,
  error: string,
  attempt: TaskAttempt,
): Promise<void> {
  const record: DeadLetterRecord<Timestamp> = {
    queue,
    payload,
    // Error messages from our code and SDKs carry no message bodies; keep them short anyway.
    error: error.slice(0, 500),
    attempts: attempt.retryCount + 1,
    correlationId: ctx.correlationId,
    createdAt: Timestamp.fromMillis(ctx.now()),
  };
  await globalPaths(ctx.db).deadLetters.doc(ctx.newId()).create(record);
}

export const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));
