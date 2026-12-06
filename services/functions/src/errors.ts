import { HttpsError } from "firebase-functions/https";
import type { DomainErrorCode } from "@rdvia/shared";
import type { ZodError } from "zod";

/** A business-rule failure the caller can act on (slot taken, closed day, invalid transition, …). */
export class DomainError extends Error {
  constructor(
    readonly code: DomainErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "DomainError";
  }
}

const STATUS_BY_CODE: Partial<Record<DomainErrorCode, "not-found" | "failed-precondition">> = {
  not_found: "not-found",
};

/** Map any error to an HttpsError with a correlation id. Internal errors never leak details. */
export function toHttpsError(err: unknown, correlationId: string): HttpsError {
  if (err instanceof HttpsError) {
    const details: unknown = err.details;
    const extra = typeof details === "object" && details !== null ? details : {};
    return new HttpsError(err.code, err.message, { ...extra, correlationId });
  }
  if (err instanceof DomainError) {
    return new HttpsError(STATUS_BY_CODE[err.code] ?? "failed-precondition", err.message, {
      code: err.code,
      correlationId,
    });
  }
  return new HttpsError("internal", "Internal error", { correlationId });
}

/** Validation error without echoing submitted values (they may contain personal data). */
export function invalidArgument(error: ZodError): HttpsError {
  const issues = error.issues.slice(0, 20).map((i) => ({ path: i.path.join("."), message: i.message }));
  return new HttpsError("invalid-argument", "Invalid request", { issues });
}
