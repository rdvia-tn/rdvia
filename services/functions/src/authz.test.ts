import { describe, expect, it } from "vitest";
import { canRun, canRunWithSupport } from "./authz.js";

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

describe("canRunWithSupport", () => {
  it("lets an operator with support access work like the owner", () => {
    expect(canRunWithSupport("appointment.create")).toBe(true);
    expect(canRunWithSupport("service.upsert")).toBe(true);
    expect(canRunWithSupport("member.remove")).toBe(true);
    expect(canRunWithSupport("client.export")).toBe(true);
  });
  it("lets a super admin close, hand over and invite to the business too (ADR-0023)", () => {
    expect(canRunWithSupport("business.delete")).toBe(true);
    expect(canRunWithSupport("business.transferOwnership")).toBe(true);
    expect(canRunWithSupport("invitation.create")).toBe(true);
  });
  it("leaves a member's own notification preferences to them", () => {
    expect(canRunWithSupport("member.setNotifications")).toBe(false);
  });
});
