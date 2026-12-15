/**
 * Billing: the plans a business subscribes to, its free trial, prepaid monthly periods paid manually (bank transfer,
 * cash, cheque) and recorded by a Rdvia operator, and what the business may use at a given moment (ADR-0015).
 * Pure functions, no Firebase: the functions enforce them and the apps show them.
 */

export const PLAN_IDS = ["starter", "pro", "business"] as const;
export type PlanId = (typeof PLAN_IDS)[number];

export interface PlanFeatures {
  /** The AI answers WhatsApp voice calls (ADR-0011). */
  voice: boolean;
  /** Bookings by the AI can require a deposit (ADR-0010). */
  deposits: boolean;
}

export interface PlanLimits {
  /** Owner and staff accounts, pending invitations included. */
  members: number;
  /** Conversations answered by the AI per month. Shown to owners; not enforced yet (ADR-0015, follow-ups). */
  aiConversationsPerMonth: number;
}

export interface PlanDefinition {
  /** Price of one monthly period in millimes (1 TND = 1000 millimes). */
  priceMillimes: number;
  features: PlanFeatures;
  limits: PlanLimits;
}

/**
 * The plan catalogue. PRICES ARE PLACEHOLDERS until the business sets them: change them here only (the apps and the
 * invoices read them from this table). A new price applies to invoices issued after the deploy.
 */
export const PLANS: Readonly<Record<PlanId, PlanDefinition>> = {
  starter: {
    priceMillimes: 49_000,
    features: { voice: false, deposits: false },
    limits: { members: 2, aiConversationsPerMonth: 300 },
  },
  pro: {
    priceMillimes: 99_000,
    features: { voice: true, deposits: true },
    limits: { members: 5, aiConversationsPerMonth: 1000 },
  },
  business: {
    priceMillimes: 199_000,
    features: { voice: true, deposits: true },
    limits: { members: 15, aiConversationsPerMonth: 3000 },
  },
};

/** Plan of a new business (the owner can change it at any time). During the trial everything is available. */
export const DEFAULT_PLAN: PlanId = "pro";
/** Features and limits during the free trial: those of the largest plan. */
export const TRIAL_PLAN: PlanId = "business";

export const TRIAL_DAYS = 14;
/** Days after the paid (or trial) period ends during which everything keeps working while the owner pays. */
export const GRACE_DAYS = 7;
/** An invoice for the next period is issued this many days before the current one ends. */
export const INVOICE_LEAD_DAYS = 7;
/** Longest trial extension an operator can give at once. */
export const MAX_TRIAL_EXTENSION_DAYS = 90;

const DAY_MS = 86_400_000;

/**
 * `trialing`: free trial. `active`: inside a paid period. `past_due`: the trial or paid period ended, still in the
 * grace period. `suspended`: grace period over; the AI no longer answers until a payment is recorded.
 */
export const SUBSCRIPTION_STATUSES = ["trialing", "active", "past_due", "suspended"] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

/** How an operator received money paid outside Rdvia (the choices of `billing.recordPayment`). */
export const BILLING_PAYMENT_METHODS = ["bank_transfer", "cash", "cheque", "other"] as const;
export type BillingPaymentMethod = (typeof BILLING_PAYMENT_METHODS)[number];

/** How an invoice was paid: recorded by an operator, or `online` (card or wallet through the gateway, verified). */
export const INVOICE_PAYMENT_METHODS = [...BILLING_PAYMENT_METHODS, "online"] as const;
export type InvoicePaymentMethod = (typeof INVOICE_PAYMENT_METHODS)[number];

/** How long an online checkout page for an invoice stays open. */
export const INVOICE_CHECKOUT_SECONDS = 30 * 60;

/** `open`: waiting for payment. `paid`: payment recorded. `void`: cancelled by an operator (a new one is issued). */
export const INVOICE_STATUSES = ["open", "paid", "void"] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

/**
 * The subscription as stored on `businesses/{businessId}.subscription`, with epoch-ms times (the functions convert
 * from Firestore timestamps). `coveredUntil` and `openInvoiceId` are kept in the record so the sweep can find the
 * businesses that need an invoice with one query.
 */
export interface SubscriptionState {
  plan: PlanId;
  trialEndsAt: number;
  /** End of the last paid period, or null before the first payment. */
  paidThrough: number | null;
}

/** End of what the business has (trial or paid). */
export function coveredUntil(s: SubscriptionState): number {
  return Math.max(s.trialEndsAt, s.paidThrough ?? 0);
}

export function subscriptionStatus(s: SubscriptionState, now: number): SubscriptionStatus {
  if (now < s.trialEndsAt) return "trialing";
  const covered = coveredUntil(s);
  if (now < covered) return "active";
  if (now < covered + GRACE_DAYS * DAY_MS) return "past_due";
  return "suspended";
}

export interface Entitlements {
  status: SubscriptionStatus;
  /** False once suspended: the AI does not answer messages or calls. The team keeps the dashboard and its data. */
  aiEnabled: boolean;
  features: PlanFeatures;
  limits: PlanLimits;
  /** End of the trial or paid period. */
  coveredUntil: number;
  /** When the AI stops if nothing is paid. */
  graceEndsAt: number;
}

/** What a business may use at `now`. */
export function entitlements(s: SubscriptionState, now: number): Entitlements {
  const status = subscriptionStatus(s, now);
  const plan = PLANS[status === "trialing" ? TRIAL_PLAN : s.plan];
  const covered = coveredUntil(s);
  return {
    status,
    aiEnabled: status !== "suspended",
    features: plan.features,
    limits: plan.limits,
    coveredUntil: covered,
    graceEndsAt: covered + GRACE_DAYS * DAY_MS,
  };
}

/** Subscription of a business created at `now`. */
export function newSubscription(now: number, plan: PlanId = DEFAULT_PLAN): SubscriptionState {
  return { plan, trialEndsAt: now + TRIAL_DAYS * DAY_MS, paidThrough: null };
}

/** `ms` plus `months` calendar months (UTC), the day clamped to the end of a shorter month (31 Jan + 1 → 28/29 Feb). */
export function addMonths(ms: number, months: number): number {
  const d = new Date(ms);
  const target = new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1, d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()),
  );
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d.getUTCDate(), lastDay));
  target.setUTCMilliseconds(d.getUTCMilliseconds());
  return target.getTime();
}

/** Whether the sweep should issue the next invoice now. At most one invoice is open at a time. */
export function invoiceDue(s: SubscriptionState, now: number, hasOpenInvoice: boolean): boolean {
  return !hasOpenInvoice && now >= coveredUntil(s) - INVOICE_LEAD_DAYS * DAY_MS;
}

export interface BillingPeriod {
  start: number;
  end: number;
}

/**
 * The period a payment recorded at `now` pays for. It follows on from what the business already had, so a payment
 * made during the grace period does not give the grace days for free. Once suspended, the new period starts on the
 * day of the payment: the business did not have the service in between.
 */
export function nextPeriod(s: SubscriptionState, now: number): BillingPeriod {
  const covered = coveredUntil(s);
  const start = now < covered + GRACE_DAYS * DAY_MS ? covered : now;
  return { start, end: addMonths(start, 1) };
}
