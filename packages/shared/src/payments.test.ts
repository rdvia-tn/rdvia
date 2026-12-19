import { describe, expect, it } from "vitest";
import { depositAmount, needsDepositHold, paymentWindowSeconds } from "./payments.js";

describe("depositAmount", () => {
  it("computes none, fixed and percent deposits in millimes", () => {
    expect(depositAmount({ type: "none" }, 60_000)).toBe(0);
    expect(depositAmount({ type: "fixed", amountMillimes: 20_000 }, 60_000)).toBe(20_000);
    expect(depositAmount({ type: "percent", percent: 20 }, 150_000)).toBe(30_000);
    expect(depositAmount({ type: "percent", percent: 33 }, 10_001)).toBe(3_300);
  });
  it("never exceeds the price (price lowered after the rule was set)", () => {
    expect(depositAmount({ type: "fixed", amountMillimes: 80_000 }, 50_000)).toBe(50_000);
  });
});

describe("needsDepositHold", () => {
  it("holds AI and client bookings with a deposit, never team bookings", () => {
    expect(needsDepositHold({ type: "ai" }, 10_000)).toBe(true);
    expect(needsDepositHold({ type: "client" }, 10_000)).toBe(true);
    expect(needsDepositHold({ type: "member" }, 10_000)).toBe(false);
    expect(needsDepositHold({ type: "operator" }, 10_000)).toBe(false);
    expect(needsDepositHold({ type: "ai" }, 0)).toBe(false);
  });
});

describe("paymentWindowSeconds", () => {
  const now = 1_000_000_000;
  it("is the rest of the hold, or null when under five minutes", () => {
    expect(paymentWindowSeconds(now + 60 * 60_000, now)).toBe(3600);
    expect(paymentWindowSeconds(now + 5 * 60_000, now)).toBe(300);
    expect(paymentWindowSeconds(now + 5 * 60_000 - 1, now)).toBeNull();
    expect(paymentWindowSeconds(now - 1, now)).toBeNull();
  });
});
