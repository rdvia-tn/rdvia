import { describe, expect, it } from "vitest";
import { GRACE_DAYS, newSubscription, TRIAL_DAYS, type SubscriptionRecord } from "@rdvia/shared";
import { bannerFor, businessEntitlements, formatDate, periodProgress, TRIAL_BANNER_DAYS } from "./logic";

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 0, 10, 9, 0);
const ts = (ms: number) => ({ toMillis: () => ms });

function record(trialEndsAt: number, paidThrough: number | null): SubscriptionRecord<{ toMillis(): number }> {
  const covered = Math.max(trialEndsAt, paidThrough ?? 0);
  return {
    plan: "pro",
    trialEndsAt: ts(trialEndsAt),
    paidThrough: paidThrough === null ? null : ts(paidThrough),
    coveredUntil: ts(covered),
    openInvoiceId: null,
    invoiceCount: 0,
    updatedAt: ts(T0),
  };
}

describe("bannerFor", () => {
  const trialEnd = newSubscription(T0).trialEndsAt;
  const at = (now: number, paidThrough: number | null = null) => {
    const e = businessEntitlements(record(trialEnd, paidThrough), now);
    if (!e) throw new Error("no entitlements");
    return bannerFor(e, now);
  };

  it("says nothing early in the trial or while paid", () => {
    expect(at(T0)).toBeNull();
    expect(at(trialEnd + DAY, trialEnd + 30 * DAY)).toBeNull();
  });
  it("warns in the last days of the trial", () => {
    expect(at(trialEnd - TRIAL_BANNER_DAYS * DAY)).toEqual({ kind: "trialEnding", date: trialEnd });
    expect(TRIAL_DAYS).toBeGreaterThan(TRIAL_BANNER_DAYS);
  });
  it("gives the date the assistant stops while past due, then says it is paused", () => {
    expect(at(trialEnd + DAY)).toEqual({ kind: "pastDue", date: trialEnd + GRACE_DAYS * DAY });
    expect(at(trialEnd + GRACE_DAYS * DAY)).toEqual({ kind: "suspended" });
  });
});

describe("businessEntitlements", () => {
  it("is null for a business without a subscription", () => {
    expect(businessEntitlements(undefined, T0)).toBeNull();
  });
});

describe("formatDate", () => {
  it("formats in the business time zone", () => {
    // 23:30 UTC on 31 Jan is already 1 Feb in Tunis (UTC+1).
    expect(formatDate(Date.UTC(2026, 0, 31, 23, 30), "Africa/Tunis", "en-GB")).toBe("1 Feb 2026");
  });
});

describe("periodProgress", () => {
  const trialEnd = newSubscription(T0).trialEndsAt;
  const at = (now: number, startedAt: number, paidThrough: number | null = null) => {
    const e = businessEntitlements(record(trialEnd, paidThrough), now);
    if (!e) throw new Error("no entitlements");
    return periodProgress(e, startedAt, now);
  };

  it("counts down the trial from the business's creation", () => {
    expect(at(T0, T0)).toEqual({ daysLeft: TRIAL_DAYS, used: 0 });
    expect(at(T0 + 7 * DAY, T0)).toEqual({ daysLeft: TRIAL_DAYS - 7, used: 7 / TRIAL_DAYS });
    // Part of a day left still counts as a day.
    expect(at(trialEnd - DAY / 2, T0)?.daysLeft).toBe(1);
  });
  it("counts down the paid period, then the grace period", () => {
    const paid = trialEnd + 30 * DAY;
    expect(at(trialEnd + 15 * DAY, trialEnd, paid)).toEqual({ daysLeft: 15, used: 0.5 });
    expect(at(trialEnd + 2 * DAY, T0)).toEqual({ daysLeft: GRACE_DAYS - 2, used: 2 / GRACE_DAYS });
  });
  it("is null once suspended", () => {
    expect(at(trialEnd + GRACE_DAYS * DAY, T0)).toBeNull();
  });
});
