import { describe, expect, it } from "vitest";
import {
  addMonths,
  coveredUntil,
  entitlements,
  GRACE_DAYS,
  INVOICE_LEAD_DAYS,
  invoiceDue,
  newSubscription,
  nextPeriod,
  PLAN_IDS,
  PLANS,
  subscriptionStatus,
  TRIAL_DAYS,
  type SubscriptionState,
} from "./billing.js";

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 0, 10, 9, 0); // 10 Jan 2026 09:00 UTC

describe("plans", () => {
  it("prices are positive whole millimes and grow with the plan", () => {
    const prices = PLAN_IDS.map((id) => PLANS[id].priceMillimes);
    for (const p of prices) expect(Number.isInteger(p) && p > 0).toBe(true);
    expect([...prices].sort((a, b) => a - b)).toEqual(prices);
  });
  it("starter has no voice or deposits; larger plans include more members", () => {
    expect(PLANS.starter.features).toEqual({ voice: false, deposits: false });
    expect(PLANS.pro.limits.members).toBeGreaterThan(PLANS.starter.limits.members);
    expect(PLANS.business.limits.members).toBeGreaterThan(PLANS.pro.limits.members);
  });
});

describe("addMonths", () => {
  it("adds calendar months and clamps to the end of a shorter month", () => {
    expect(addMonths(T0, 1)).toBe(Date.UTC(2026, 1, 10, 9, 0));
    expect(addMonths(Date.UTC(2026, 0, 31), 1)).toBe(Date.UTC(2026, 1, 28));
    expect(addMonths(Date.UTC(2028, 0, 31), 1)).toBe(Date.UTC(2028, 1, 29));
    expect(addMonths(Date.UTC(2026, 11, 15), 1)).toBe(Date.UTC(2027, 0, 15));
  });
});

describe("subscriptionStatus and entitlements", () => {
  const sub = newSubscription(T0);

  it("starts a trial of TRIAL_DAYS with every feature", () => {
    expect(sub.trialEndsAt).toBe(T0 + TRIAL_DAYS * DAY);
    const e = entitlements({ ...sub, plan: "starter" }, T0 + DAY);
    expect(e.status).toBe("trialing");
    expect(e.aiEnabled).toBe(true);
    expect(e.features).toEqual({ voice: true, deposits: true });
  });

  it("goes past due when the trial ends unpaid, then suspended after the grace period", () => {
    const end = sub.trialEndsAt;
    expect(subscriptionStatus(sub, end - 1)).toBe("trialing");
    expect(subscriptionStatus(sub, end)).toBe("past_due");
    expect(entitlements(sub, end).aiEnabled).toBe(true);
    expect(subscriptionStatus(sub, end + GRACE_DAYS * DAY - 1)).toBe("past_due");
    expect(subscriptionStatus(sub, end + GRACE_DAYS * DAY)).toBe("suspended");
    expect(entitlements(sub, end + GRACE_DAYS * DAY).aiEnabled).toBe(false);
  });

  it("is active inside a paid period, with the features of the chosen plan", () => {
    const paid: SubscriptionState = { plan: "starter", trialEndsAt: T0, paidThrough: T0 + 30 * DAY };
    const e = entitlements(paid, T0 + DAY);
    expect(e.status).toBe("active");
    expect(e.features.voice).toBe(false);
    expect(e.limits).toEqual(PLANS.starter.limits);
    expect(e.coveredUntil).toBe(T0 + 30 * DAY);
    expect(e.graceEndsAt).toBe(T0 + (30 + GRACE_DAYS) * DAY);
  });

  it("stays trialing when paid before the trial ends", () => {
    const early: SubscriptionState = { ...sub, paidThrough: addMonths(sub.trialEndsAt, 1) };
    expect(subscriptionStatus(early, T0 + DAY)).toBe("trialing");
    expect(subscriptionStatus(early, sub.trialEndsAt + DAY)).toBe("active");
    expect(coveredUntil(early)).toBe(addMonths(sub.trialEndsAt, 1));
  });
});

describe("invoiceDue", () => {
  const sub = newSubscription(T0);
  it("is due INVOICE_LEAD_DAYS before the covered period ends, once", () => {
    const from = sub.trialEndsAt - INVOICE_LEAD_DAYS * DAY;
    expect(invoiceDue(sub, from - 1, false)).toBe(false);
    expect(invoiceDue(sub, from, false)).toBe(true);
    expect(invoiceDue(sub, from, true)).toBe(false);
  });
});

describe("nextPeriod", () => {
  const sub: SubscriptionState = { plan: "pro", trialEndsAt: T0, paidThrough: null };
  it("follows on from the covered period when paid early or during the grace period", () => {
    expect(nextPeriod(sub, T0 - DAY)).toEqual({ start: T0, end: addMonths(T0, 1) });
    expect(nextPeriod(sub, T0 + 3 * DAY)).toEqual({ start: T0, end: addMonths(T0, 1) });
  });
  it("starts on the payment day once suspended", () => {
    const now = T0 + (GRACE_DAYS + 10) * DAY;
    expect(nextPeriod(sub, now)).toEqual({ start: now, end: addMonths(now, 1) });
  });
});
