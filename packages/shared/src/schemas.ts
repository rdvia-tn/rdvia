import { z } from "zod";
import {
  APPOINTMENT_STATUSES,
  BUSINESS_TYPES,
  CHANNELS,
  LANGUAGES,
  LOCK_UNIT_MIN,
  REASON_CATEGORIES,
  ROLES,
  type BusinessType,
} from "./constants.js";
import { isE164 } from "./phone.js";
import { DEFAULT_DEPOSIT_HOLD_MIN, DEPOSIT_HOLD_CHOICES } from "./payments.js";
import { DEFAULT_REMINDER_OFFSETS, MAX_REMINDERS, REMINDER_OFFSET_CHOICES } from "./reminders.js";

// ---------- primitives ----------

export const idSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,64}$/, "invalid id")
  .describe("Firestore document id");
export const e164Schema = z.string().refine(isE164, "phone must be E.164, e.g. +21620123456");
export const languageSchema = z.enum(LANGUAGES);
export const businessTypeSchema = z.enum(BUSINESS_TYPES);
export const roleSchema = z.enum(ROLES);
export const appointmentStatusSchema = z.enum(APPOINTMENT_STATUSES);
export const channelSchema = z.enum(CHANNELS);

/** Local wall-clock time `HH:MM`, 00:00 to 24:00 (24:00 only as an interval end). */
export const localTimeSchema = z.string().regex(/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$|^24:00$/, "time must be HH:MM");
/** Local calendar date `YYYY-MM-DD`. */
export const localDateSchema = z.iso.date();
/** Instant as ISO-8601 with offset, e.g. `2026-12-07T09:00:00.000Z`. */
export const instantSchema = z.iso.datetime({ offset: true });

const minutes = (t: string): number => {
  const [h, m] = t.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};
const multipleOfLock = (n: number): boolean => n % LOCK_UNIT_MIN === 0;

/** Half-open local interval [start, end) within one day. Must be aligned to the lock unit. */
export const localIntervalSchema = z
  .object({ start: localTimeSchema, end: localTimeSchema })
  .strict()
  .refine((i) => i.start !== "24:00", { error: "start cannot be 24:00", path: ["start"] })
  .refine((i) => minutes(i.start) < minutes(i.end), { error: "start must be before end", path: ["end"] })
  .refine((i) => multipleOfLock(minutes(i.start)) && multipleOfLock(minutes(i.end)), {
    error: `times must be multiples of ${String(LOCK_UNIT_MIN)} minutes`,
  });
export type LocalInterval = z.infer<typeof localIntervalSchema>;

const intervalsSchema = z
  .array(localIntervalSchema)
  .max(4)
  .refine(
    (list) => {
      const sorted = [...list].sort((a, b) => minutes(a.start) - minutes(b.start));
      return sorted.every((cur, i) => i === 0 || minutes(sorted[i - 1]?.end ?? "00:00") <= minutes(cur.start));
    },
    { error: "intervals must not overlap" },
  );

/** Weekly opening hours: ISO weekday ("1" = Monday … "7" = Sunday) → intervals. A missing or empty day is closed. */
export const weeklyHoursSchema = z
  .object({
    "1": intervalsSchema,
    "2": intervalsSchema,
    "3": intervalsSchema,
    "4": intervalsSchema,
    "5": intervalsSchema,
    "6": intervalsSchema,
    "7": intervalsSchema,
  })
  .partial()
  .strict();
export type WeeklyHours = z.infer<typeof weeklyHoursSchema>;

// ---------- money ----------

/** Integer millimes (1 TND = 1000 millimes), max 100 000 TND. */
export const millimesSchema = z.int().min(0).max(100_000_000);

export const depositRuleSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("none") }).strict(),
  z.object({ type: z.literal("fixed"), amountMillimes: millimesSchema.min(1) }).strict(),
  z.object({ type: z.literal("percent"), percent: z.int().min(1).max(100) }).strict(),
]);
export type DepositRule = z.infer<typeof depositRuleSchema>;

/** Text in up to three languages; at least one must be set. */
export const localizedTextSchema = z
  .object({
    en: z.string().trim().min(1).max(80),
    fr: z.string().trim().min(1).max(80),
    ar: z.string().trim().min(1).max(80),
  })
  .partial()
  .strict()
  .refine((t) => Object.values(t).some(Boolean), { error: "at least one language is required" });
export type LocalizedText = z.infer<typeof localizedTextSchema>;

// ---------- tenant configuration ----------

export const businessSettingsSchema = z
  .object({
    /** Grid for offered slots, in minutes. */
    slotStepMin: z.int().refine((n) => [5, 10, 15, 20, 30, 60].includes(n), "unsupported slot step"),
    /** Minimum time between now and a booking made by a client (not enforced for staff bookings). */
    minNoticeMin: z
      .int()
      .min(0)
      .max(7 * 24 * 60),
    /** How far ahead clients can book. */
    maxDaysAhead: z.int().min(1).max(365),
    /** Reminder offsets in minutes before the start; empty = no reminders. Absent on businesses created before. */
    reminderOffsetsMin: z
      .array(z.union(REMINDER_OFFSET_CHOICES.map((n) => z.literal(n))))
      .max(MAX_REMINDERS)
      .refine((a) => new Set(a).size === a.length, "duplicate offset")
      .optional(),
    /** How long a slot booked by the AI is held while the client pays the deposit. */
    depositHoldMin: z.union(DEPOSIT_HOLD_CHOICES.map((n) => z.literal(n))).optional(),
    /** WhatsApp calls (ADR-0011): answered by the assistant when enabled; recorded only when `recordCalls`. */
    voice: z.object({ enabled: z.boolean(), recordCalls: z.boolean() }).strict().optional(),
  })
  .strict();
export type BusinessSettings = z.infer<typeof businessSettingsSchema>;

export const DEFAULT_BUSINESS_SETTINGS = {
  slotStepMin: 15,
  minNoticeMin: 60,
  maxDaysAhead: 60,
  reminderOffsetsMin: [...DEFAULT_REMINDER_OFFSETS],
  depositHoldMin: DEFAULT_DEPOSIT_HOLD_MIN,
  voice: { enabled: false, recordCalls: false },
} satisfies BusinessSettings;

export type EffectiveSettings = Omit<BusinessSettings, "reminderOffsetsMin" | "depositHoldMin" | "voice"> & {
  reminderOffsetsMin: NonNullable<BusinessSettings["reminderOffsetsMin"]>;
  depositHoldMin: NonNullable<BusinessSettings["depositHoldMin"]>;
  voice: NonNullable<BusinessSettings["voice"]>;
};

/** Stored settings with defaults for fields added later (businesses created before Phase 3 lack them). */
export function effectiveSettings(settings: BusinessSettings): EffectiveSettings {
  return {
    ...settings,
    reminderOffsetsMin: settings.reminderOffsetsMin ?? [...DEFAULT_REMINDER_OFFSETS],
    depositHoldMin: settings.depositHoldMin ?? DEFAULT_DEPOSIT_HOLD_MIN,
    voice: settings.voice ?? { enabled: false, recordCalls: false },
  };
}

/** Editable business profile (stored on `businesses/{businessId}` with server-set fields). */
export const businessProfileSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    type: businessTypeSchema,
    defaultLanguage: languageSchema,
    phone: e164Schema.optional(),
  })
  .strict();
export type BusinessProfile = z.infer<typeof businessProfileSchema>;

export const serviceInputSchema = z
  .object({
    name: localizedTextSchema,
    durationMin: z
      .int()
      .min(LOCK_UNIT_MIN)
      .max(8 * 60)
      .refine(multipleOfLock, `multiple of ${String(LOCK_UNIT_MIN)}`),
    bufferMin: z
      .int()
      .min(0)
      .max(120)
      .refine(multipleOfLock, `multiple of ${String(LOCK_UNIT_MIN)}`),
    priceMillimes: millimesSchema,
    deposit: depositRuleSchema,
    active: z.boolean(),
  })
  .strict()
  .refine((s) => s.deposit.type !== "fixed" || s.deposit.amountMillimes <= s.priceMillimes, {
    error: "deposit cannot exceed the price",
    path: ["deposit"],
  });
export type ServiceInput = z.infer<typeof serviceInputSchema>;

export const staffInputSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    serviceIds: z.array(idSchema).max(100),
    /** Own working hours; `null` = same as the business opening hours. Always capped by opening hours. */
    hours: weeklyHoursSchema.nullable(),
    active: z.boolean(),
  })
  .strict();
export type StaffInput = z.infer<typeof staffInputSchema>;

/** Closure or special hours over a date range (holidays, Ramadan hours). */
export const exceptionInputSchema = z
  .object({
    label: z.string().trim().min(1).max(80),
    from: localDateSchema,
    to: localDateSchema,
    closed: z.boolean(),
    /** Opening intervals on each day of the range when `closed` is false. */
    intervals: intervalsSchema,
  })
  .strict()
  .refine((e) => e.from <= e.to, { error: "from must be on or before to", path: ["to"] })
  .refine((e) => e.closed || e.intervals.length > 0, { error: "special hours need intervals", path: ["intervals"] })
  .refine((e) => !e.closed || e.intervals.length === 0, { error: "a closure has no intervals", path: ["intervals"] });
export type ExceptionInput = z.infer<typeof exceptionInputSchema>;

// ---------- clients and appointments ----------

export const consentSchema = z
  .object({
    whatsapp: z.boolean(),
  })
  .strict();

export const clientInputSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    phone: e164Schema,
    preferredLanguage: languageSchema,
    consent: consentSchema,
  })
  .strict();
export type ClientInput = z.infer<typeof clientInputSchema>;

/** Reason categories valid for a business type. */
export function reasonCategorySchema(type: BusinessType) {
  return z.enum(REASON_CATEGORIES[type]);
}

// ---------- waitlist (landing page) ----------

/** Mirrors `infra/firestore.rules` → isValidSignup. Used by tooling (export, tests), not by the landing page. */
export const waitlistSignupSchema = z
  .object({
    whatsapp: e164Schema,
    business_type: businessTypeSchema,
    business_name: z.string().max(120),
    email: z.union([
      z.literal(""),
      z
        .string()
        .max(254)
        .regex(/[^\s@]+@[^\s@]+[.][^\s@]{2,}/),
    ]),
    consent: z.literal(true),
    language: languageSchema,
    page: z.string().max(500),
    referrer: z.string().max(500),
    utm_source: z.string().max(200).optional(),
    utm_medium: z.string().max(200).optional(),
    utm_campaign: z.string().max(200).optional(),
    utm_content: z.string().max(200).optional(),
    utm_term: z.string().max(200).optional(),
  })
  .strict();
export type WaitlistSignup = z.infer<typeof waitlistSignupSchema>;
