import { entitlements, type Entitlements, type SubscriptionRecord, type SubscriptionState } from "@rdvia/shared";

/** Anything with `toMillis()`: Firestore Timestamps from the web SDK. */
interface Millis {
  toMillis(): number;
}

/** Stored subscription (web SDK timestamps) → the pure state of `@rdvia/shared` billing. */
export function toState(s: SubscriptionRecord<Millis>): SubscriptionState {
  return { plan: s.plan, trialEndsAt: s.trialEndsAt.toMillis(), paidThrough: s.paidThrough?.toMillis() ?? null };
}

/** Show the trial-ending banner this many days before the trial ends. */
export const TRIAL_BANNER_DAYS = 3;
const DAY_MS = 86_400_000;

export type Banner =
  { kind: "trialEnding"; date: number } | { kind: "pastDue"; date: number } | { kind: "suspended" } | null;

/** The billing banner shown to owners on every page, or null when there is nothing to say. */
export function bannerFor(e: Entitlements, now: number): Banner {
  switch (e.status) {
    case "suspended":
      return { kind: "suspended" };
    case "past_due":
      return { kind: "pastDue", date: e.graceEndsAt };
    case "trialing":
      return e.coveredUntil - now <= TRIAL_BANNER_DAYS * DAY_MS ? { kind: "trialEnding", date: e.coveredUntil } : null;
    case "active":
      return null;
  }
}

/** Entitlements of a business document, or null when it has no subscription (created before billing). */
export function businessEntitlements(
  subscription: SubscriptionRecord<Millis> | undefined,
  now: number,
): Entitlements | null {
  return subscription ? entitlements(toState(subscription), now) : null;
}

/** A date (no time) in the business's time zone. */
export function formatDate(ms: number, zone: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: zone }).format(ms);
}

export interface PeriodProgress {
  /** Whole days left before the next step (trial end, paid period end, assistant paused). */
  daysLeft: number;
  /** Share of the current window already used, 0..1. */
  used: number;
}

/**
 * Days left and progress for the status card. The window is the trial (from `startedAt`, the business's creation),
 * the paid period (from `startedAt`, the period start of the last paid invoice) or the grace period. Null when
 * suspended: nothing is running out any more.
 */
export function periodProgress(e: Entitlements, startedAt: number, now: number): PeriodProgress | null {
  if (e.status === "suspended") return null;
  const start = e.status === "past_due" ? e.coveredUntil : startedAt;
  const end = e.status === "past_due" ? e.graceEndsAt : e.coveredUntil;
  const total = Math.max(end - start, 1);
  return {
    daysLeft: Math.max(0, Math.ceil((end - now) / DAY_MS)),
    used: Math.min(1, Math.max(0, (now - start) / total)),
  };
}
