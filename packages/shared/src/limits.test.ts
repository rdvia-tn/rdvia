import { describe, expect, it } from "vitest";
import { AUDIT_RETENTION_DAYS, daysFrom, RATE_LIMITS, rateLimitWindow, type RateLimitPolicy } from "./limits.js";

const T = Date.parse("2026-12-07T10:00:30Z");

describe("rateLimitWindow", () => {
  it("puts commands without their own limit in the shared default window", () => {
    const w = rateLimitWindow(RATE_LIMITS, "u1", "availability.get", T);
    expect(w.bucket).toBe("default");
    expect(w.limit).toBe(120);
    expect(w.windowStart).toBe(Date.parse("2026-12-07T10:00:00Z"));
    expect(w.windowEnd).toBe(Date.parse("2026-12-07T10:01:00Z"));
    expect(w.docId).toBe(`u1_default_${String(Date.parse("2026-12-07T10:00:00Z") / 1000)}`);
    expect(rateLimitWindow(RATE_LIMITS, "u1", "appointment.create", T).docId).toBe(w.docId);
  });

  it("gives sensitive commands their own, longer window", () => {
    const w = rateLimitWindow(RATE_LIMITS, "u1", "business.create", T);
    expect(w.bucket).toBe("business.create");
    expect(w.limit).toBe(5);
    expect(w.windowStart).toBe(Date.parse("2026-12-07T10:00:00Z"));
    expect(w.windowEnd).toBe(Date.parse("2026-12-07T11:00:00Z"));
  });

  it("starts a new window at the boundary and separates users", () => {
    const policy: RateLimitPolicy = { default: { limit: 2, windowSec: 60 } };
    const a = rateLimitWindow(policy, "u1", "availability.get", Date.parse("2026-12-07T10:00:59.999Z"));
    const b = rateLimitWindow(policy, "u1", "availability.get", Date.parse("2026-12-07T10:01:00Z"));
    expect(a.docId).not.toBe(b.docId);
    expect(rateLimitWindow(policy, "u2", "availability.get", T).docId).not.toBe(a.docId);
  });
});

describe("retention", () => {
  it("adds whole days", () => {
    expect(daysFrom(T, AUDIT_RETENTION_DAYS) - T).toBe(365 * 24 * 3600 * 1000);
  });
});
