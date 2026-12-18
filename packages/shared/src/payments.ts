import type { DepositRule } from "./schemas.js";

/**
 * Deposits: how much a booking needs, how long the slot is held while the client pays, and the payment states.
 * Pure functions; the gateway adapter lives in @rdvia/payments and the flow in the functions (ADR-0010).
 */

/** Deposit in millimes for a service price and its rule. */
export function depositAmount(rule: DepositRule, priceMillimes: number): number {
  if (rule.type === "none") return 0;
  if (rule.type === "fixed") return Math.min(rule.amountMillimes, priceMillimes);
  return Math.round((priceMillimes * rule.percent) / 100);
}

/**
 * Who has to pay a deposit to hold a slot: bookings made by the AI receptionist (or a client directly). Bookings
 * made by the team are confirmed straight away; the team collects any deposit itself. A Rdvia operator booking for
 * the business with support access (ADR-0022) counts as the team.
 */
export function needsDepositHold(createdBy: { type: string }, amountMillimes: number): boolean {
  return amountMillimes > 0 && createdBy.type !== "member" && createdBy.type !== "operator";
}

/** Hold durations an owner can choose (minutes). */
export const DEPOSIT_HOLD_CHOICES = [15, 30, 60, 120, 240, 720, 1440] as const;
export type DepositHold = (typeof DEPOSIT_HOLD_CHOICES)[number];
export const DEFAULT_DEPOSIT_HOLD_MIN: DepositHold = 60;

/** A payment link is not created when less than this is left on the hold: the client could not finish in time. */
export const MIN_PAYMENT_WINDOW_SECONDS = 5 * 60;

/**
 * `pending`: link created, not paid. `paid`: confirmed by the gateway (verified, not just announced by a webhook).
 * `failed` / `expired`: no money taken. `paid_late`: money taken after the hold expired and the slot was released;
 * the team must refund or rebook (`refunded` once done).
 */
export const PAYMENT_STATUSES = ["pending", "paid", "failed", "expired", "paid_late", "refunded"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const PAYMENT_PROVIDERS = ["flouci"] as const;
export type PaymentProviderName = (typeof PAYMENT_PROVIDERS)[number];

/** Seconds a new payment link stays open: the rest of the hold. Null when too short to be worth sending. */
export function paymentWindowSeconds(holdUntil: number, now: number): number | null {
  const seconds = Math.floor((holdUntil - now) / 1000);
  return seconds >= MIN_PAYMENT_WINDOW_SECONDS ? seconds : null;
}
