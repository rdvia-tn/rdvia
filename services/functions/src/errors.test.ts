import { HttpsError } from "firebase-functions/https";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { DomainError, invalidArgument, toHttpsError } from "./errors.js";

describe("toHttpsError", () => {
  it("maps domain errors to failed-precondition with a code", () => {
    const e = toHttpsError(new DomainError("slot_unavailable", "taken"), "c-1");
    expect(e.code).toBe("failed-precondition");
    expect(e.details).toEqual({ code: "slot_unavailable", correlationId: "c-1" });
  });
  it("maps not_found to not-found", () => {
    expect(toHttpsError(new DomainError("not_found", "x"), "c").code).toBe("not-found");
  });
  it("keeps HttpsErrors and adds the correlation id", () => {
    const e = toHttpsError(new HttpsError("permission-denied", "no", { a: 1 }), "c-2");
    expect(e.code).toBe("permission-denied");
    expect(e.details).toEqual({ a: 1, correlationId: "c-2" });
  });
  it("hides internal error details", () => {
    const e = toHttpsError(new Error("db password is hunter2"), "c-3");
    expect(e.code).toBe("internal");
    expect(e.message).toBe("Internal error");
    expect(JSON.stringify(e.details)).not.toContain("hunter2");
  });
});

describe("invalidArgument", () => {
  it("lists paths and messages without echoing values", () => {
    const r = z.object({ phone: z.string().regex(/^\+/) }).safeParse({ phone: "20123456" });
    if (r.success) throw new Error("expected failure");
    const e = invalidArgument(r.error);
    expect(e.code).toBe("invalid-argument");
    expect(JSON.stringify(e.details)).toContain("phone");
    expect(JSON.stringify(e.details)).not.toContain("20123456");
  });
});
