import { describe, expect, it, vi } from "vitest";

vi.mock("./firebase", () => ({ services: () => ({}) }));
const { ApiError, describeError, errorKey, toApiError } = await import("./api");

const fnError = (code: string, details?: unknown) => Object.assign(new Error("x"), { code, details });

describe("toApiError", () => {
  it("keeps the domain code and the correlation id", () => {
    const e = toApiError(fnError("functions/failed-precondition", { code: "slot_unavailable", correlationId: "c-1" }));
    expect(e).toBeInstanceOf(ApiError);
    expect(e).toMatchObject({ kind: "domain", code: "slot_unavailable", ref: "c-1" });
  });

  it.each([
    ["functions/invalid-argument", "invalid"],
    ["functions/permission-denied", "permission"],
    ["functions/unauthenticated", "unauthenticated"],
    ["functions/resource-exhausted", "rateLimited"],
    ["functions/unavailable", "network"],
    ["functions/internal", "internal"],
  ])("%s → %s", (code, kind) => {
    expect(toApiError(fnError(code)).kind).toBe(kind);
  });

  it("ignores unknown domain codes and non-errors", () => {
    expect(toApiError(fnError("functions/failed-precondition", { code: "made_up" })).kind).toBe("internal");
    expect(toApiError("boom").kind).toBe("internal");
    expect(toApiError(null).ref).toBeNull();
  });
});

describe("errorKey", () => {
  it("maps errors to translation keys", () => {
    expect(errorKey(fnError("functions/not-found", { code: "not_found" }))).toBe("errors.domain.not_found");
    expect(errorKey(fnError("functions/invalid-argument"))).toBe("errors.invalid");
    expect(errorKey(fnError("functions/unauthenticated"))).toBe("errors.permission");
    expect(errorKey(fnError("functions/deadline-exceeded"))).toBe("errors.network");
    expect(errorKey(fnError("functions/resource-exhausted", { retryAfterSec: 30 }))).toBe("errors.rateLimited");
    expect(errorKey(new Error("?"))).toBe("errors.generic");
    expect(describeError(fnError("functions/internal", { correlationId: "r" }))).toEqual({
      key: "errors.generic",
      ref: "r",
    });
  });
});
