import { describe, expect, it } from "vitest";
import { canRun } from "./authz.js";

describe("canRun", () => {
  it("lets owners run everything", () => {
    expect(canRun("owner", "service.upsert")).toBe(true);
    expect(canRun("owner", "client.delete")).toBe(true);
  });
  it("lets staff book and read availability, not configure or erase", () => {
    expect(canRun("staff", "appointment.create")).toBe(true);
    expect(canRun("staff", "appointment.setStatus")).toBe(true);
    expect(canRun("staff", "availability.get")).toBe(true);
    expect(canRun("staff", "service.upsert")).toBe(false);
    expect(canRun("staff", "business.setOpeningHours")).toBe(false);
    expect(canRun("staff", "client.delete")).toBe(false);
  });
  it("denies non-members", () => {
    expect(canRun(null, "availability.get")).toBe(false);
  });
});
