/**
 * Appointment reminders: which reminders an appointment gets and when they are due. Pure functions; the functions
 * schedule and send them (ADR-0009). Reminders are business-initiated WhatsApp messages, so they are always sent as
 * pre-approved templates, and only to clients who opted in.
 */

/** Offsets (minutes before the start) an owner can choose from. */
export const REMINDER_OFFSET_CHOICES = [60, 120, 180, 360, 720, 1440, 2880] as const;
export type ReminderOffset = (typeof REMINDER_OFFSET_CHOICES)[number];

/** Default: the day before and two hours before. */
export const DEFAULT_REMINDER_OFFSETS: readonly ReminderOffset[] = [1440, 120];

/** At most this many reminders per appointment. */
export const MAX_REMINDERS = 3;

export const REMINDER_STATUSES = ["scheduled", "queued", "sent", "skipped", "failed", "cancelled"] as const;
export type ReminderStatus = (typeof REMINDER_STATUSES)[number];

/** Why a reminder was not sent. Categories only. */
export const REMINDER_SKIP_REASONS = [
  "no_consent",
  "not_confirmed",
  "moved",
  "no_phone",
  "not_linked",
  "late",
] as const;
export type ReminderSkipReason = (typeof REMINDER_SKIP_REASONS)[number];

/** A reminder is not created when it would be due less than this long after the booking. */
export const REMINDER_MIN_LEAD_MS = 15 * 60 * 1000;

/** The dispatcher queues reminders due within this window (it runs more often than that). */
export const REMINDER_DISPATCH_LOOKAHEAD_MS = 10 * 60 * 1000;

/** A reminder found more than this late (dispatcher outage) is skipped: a late reminder confuses more than it helps. */
export const REMINDER_LATE_GRACE_MS = 30 * 60 * 1000;

/**
 * A reminder sent more than this long after its due time counts as late in the delivery SLO (docs/architecture.md:
 * sent by due time + 5 min). Late sends still go out; they only spend error budget.
 */
export const REMINDER_ON_TIME_MS = 5 * 60 * 1000;

export type ReminderTimeliness = "on_time" | "late";

/** Whether a reminder due at `dueAt` and sent at `sentAt` (epoch ms) was on time for the SLO. */
export function reminderTimeliness(dueAt: number, sentAt: number): ReminderTimeliness {
  return sentAt - dueAt <= REMINDER_ON_TIME_MS ? "on_time" : "late";
}

export interface PlannedReminder {
  offsetMin: ReminderOffset;
  dueAt: number;
}

/**
 * Reminders for an appointment starting at `startAt` (epoch ms), booked or moved at `now`. Offsets whose due time
 * is too close to now (or past) are dropped; duplicates are ignored. Sorted by due time.
 */
export function planReminders(startAt: number, offsets: readonly ReminderOffset[], now: number): PlannedReminder[] {
  const unique = [...new Set(offsets)];
  return unique
    .map((offsetMin) => ({ offsetMin, dueAt: startAt - offsetMin * 60_000 }))
    .filter((r) => r.dueAt - now >= REMINDER_MIN_LEAD_MS)
    .sort((a, b) => a.dueAt - b.dueAt);
}

/** Document id of a reminder: one per appointment and offset, so planning again overwrites instead of duplicating. */
export const reminderId = (appointmentId: string, offsetMin: number): string => `${appointmentId}_${String(offsetMin)}`;

export type DispatchDecision = "queue" | "late" | "wait";

/** What the dispatcher does with a scheduled reminder at `now`. */
export function dispatchDecision(dueAt: number, now: number): DispatchDecision {
  if (dueAt < now - REMINDER_LATE_GRACE_MS) return "late";
  if (dueAt <= now + REMINDER_DISPATCH_LOOKAHEAD_MS) return "queue";
  return "wait";
}
