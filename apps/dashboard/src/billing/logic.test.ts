import { describe, expect, it } from "vitest";
import { GRACE_DAYS, newSubscription, TRIAL_DAYS, type SubscriptionRecord } from "@rdvia/shared";
import { bannerFor, businessEntitlements, formatDate, TRIAL_BANNER_DAYS } from "./logic";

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
