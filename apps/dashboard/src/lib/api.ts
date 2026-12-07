import { DOMAIN_ERROR_CODES, type Command, type CommandResults, type DomainErrorCode } from "@rdvia/shared";
import { httpsCallable } from "firebase/functions";
import { services } from "./firebase";

export type ApiErrorKind =
  "domain" | "invalid" | "permission" | "unauthenticated" | "rateLimited" | "network" | "internal";

/** A failed `api` call, reduced to what the UI needs: a kind, a domain code and the server correlation id. */
export class ApiError extends Error {
  constructor(
    readonly kind: ApiErrorKind,
    readonly code: DomainErrorCode | null,
    readonly ref: string | null,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

function isDomainCode(value: unknown): value is DomainErrorCode {
  return typeof value === "string" && (DOMAIN_ERROR_CODES as readonly string[]).includes(value);
}

/** Map an error thrown by `httpsCallable` (FunctionsError: `code` = "functions/<status>", `details`). */
export function toApiError(err: unknown): ApiError {
  if (err instanceof ApiError) return err;
  const e = (typeof err === "object" && err !== null ? err : {}) as {
    code?: unknown;
    details?: unknown;
    message?: unknown;
  };
  const status = typeof e.code === "string" ? e.code.replace(/^functions\//, "") : "";
  const details = (typeof e.details === "object" && e.details !== null ? e.details : {}) as {
    code?: unknown;
    correlationId?: unknown;
  };
  const ref = typeof details.correlationId === "string" ? details.correlationId : null;
  const message = typeof e.message === "string" ? e.message : "Request failed";
  const code = isDomainCode(details.code) ? details.code : null;

  if (code) return new ApiError("domain", code, ref, message);
  switch (status) {
    case "invalid-argument":
      return new ApiError("invalid", null, ref, message);
    case "permission-denied":
      return new ApiError("permission", null, ref, message);
    case "unauthenticated":
      return new ApiError("unauthenticated", null, ref, message);
    case "resource-exhausted":
      return new ApiError("rateLimited", null, ref, message);
    case "unavailable":
    case "deadline-exceeded":
      return new ApiError("network", null, ref, message);
    default:
      return new ApiError("internal", null, ref, message);
  }
}

/** Run one command through the `api` callable (all tenant writes go through it). */
export async function run<C extends Command>(command: C): Promise<CommandResults[C["type"]]> {
  const call = httpsCallable<C, CommandResults[C["type"]]>(services().functions, "api");
  try {
    const result = await call(command);
    return result.data;
  } catch (err) {
    throw toApiError(err);
  }
}

export type ErrorKey =
  | `errors.domain.${DomainErrorCode}`
  | "errors.invalid"
  | "errors.permission"
  | "errors.rateLimited"
  | "errors.network"
  | "errors.generic";

/** An error ready to show: i18n key and server reference. */
export interface ShownError {
  key: ErrorKey;
  ref: string | null;
}

export function describeError(err: unknown): ShownError {
  return { key: errorKey(err), ref: toApiError(err).ref };
}

/** i18n key for an error shown to the user. */
export function errorKey(err: unknown): ErrorKey {
  const e = toApiError(err);
  switch (e.kind) {
    case "domain":
      return `errors.domain.${e.code ?? "not_found"}`;
    case "invalid":
      return "errors.invalid";
    case "permission":
    case "unauthenticated":
      return "errors.permission";
    case "rateLimited":
      return "errors.rateLimited";
    case "network":
      return "errors.network";
    case "internal":
      return "errors.generic";
  }
}
