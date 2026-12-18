import type { CommandType } from "./commands.js";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Audit entries are deleted after this many days (Firestore TTL on `expireAt`, ADR-0013). */
export const AUDIT_RETENTION_DAYS = 365;
/** Dead letters are deleted after this many days: long enough to review and replay, short enough to hold little. */
export const DEAD_LETTER_RETENTION_DAYS = 30;

export const daysFrom = (now: number, days: number): number => now + days * DAY_MS;

/** At most `limit` calls per `windowSec` seconds. */
export interface RateLimit {
  limit: number;
  windowSec: number;
}

/** Per-user limits on the `api` callable. Commands without their own entry share the `default` budget. */
export type RateLimitPolicy = { default: RateLimit } & Partial<Record<CommandType, RateLimit>>;

/**
 * Generous for people (the dashboard sends a handful of commands per action), tight for what an attacker with a
 * stolen session would abuse: creating businesses, sending invitations, exporting client data.
 */
export const RATE_LIMITS: RateLimitPolicy = {
  default: { limit: 120, windowSec: 60 },
  "business.create": { limit: 5, windowSec: 3600 },
  "invitation.create": { limit: 30, windowSec: 3600 },
  "client.export": { limit: 20, windowSec: 3600 },
  "conversation.reply": { limit: 60, windowSec: 60 },
  "business.transferOwnership": { limit: 5, windowSec: 3600 },
  "business.delete": { limit: 5, windowSec: 3600 },
  "account.delete": { limit: 5, windowSec: 3600 },
  /** Each new checkout is a gateway call (reused while open, so people rarely need more than one). */
  "billing.payOnline": { limit: 20, windowSec: 3600 },
  /** Opening a business shows its clients to an operator (ADR-0022): a stolen operator session cannot open them all. */
  "support.open": { limit: 30, windowSec: 3600 },
};

/** How long a Rdvia operator's support access to a business lasts once opened; opening again starts it over. */
export const SUPPORT_ACCESS_MINUTES = 60;

/**
 * Deleting an account or a business, or transferring a business, needs a sign-in at most this old (the ID token's
 * `auth_time`): a stolen session alone cannot destroy data. The app asks the user to sign in again.
 */
export const RECENT_SIGN_IN_MS = 5 * 60 * 1000;

export interface RateLimitWindow {
  /** Which budget the command spends: its own name, or `default`. */
  bucket: string;
  limit: number;
  /** Counter document id: one per user, bucket and fixed window. */
  docId: string;
  windowStart: number;
  windowEnd: number;
}

/** The fixed window that a call at `now` (epoch ms) falls into. */
export function rateLimitWindow(
  policy: RateLimitPolicy,
  uid: string,
  command: CommandType,
  now: number,
): RateLimitWindow {
  const own = policy[command];
  const bucket = own ? command : "default";
  const { limit, windowSec } = own ?? policy.default;
  const windowMs = windowSec * 1000;
  const windowStart = Math.floor(now / windowMs) * windowMs;
  return {
    bucket,
    limit,
    docId: `${uid}_${bucket}_${String(windowStart / 1000)}`,
    windowStart,
    windowEnd: windowStart + windowMs,
  };
}
