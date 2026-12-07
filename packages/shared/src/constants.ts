/** Business verticals Rdvia supports. Matches the landing page waitlist (`infra/firestore.rules`). */
export const BUSINESS_TYPES = ["clinic", "dentist", "salon", "garage", "gym"] as const;
export type BusinessType = (typeof BUSINESS_TYPES)[number];

/** UI and conversation languages. */
export const LANGUAGES = ["en", "fr", "ar"] as const;
export type Language = (typeof LANGUAGES)[number];

/** Member roles, stored in Auth custom claims (`r`) and in `members` docs. */
export const ROLES = ["owner", "staff"] as const;
export type Role = (typeof ROLES)[number];

export const APPOINTMENT_STATUSES = ["pending_deposit", "confirmed", "cancelled", "completed", "no_show"] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];

/** Statuses that occupy the calendar (hold slot locks). */
export const ACTIVE_APPOINTMENT_STATUSES = [
  "pending_deposit",
  "confirmed",
] as const satisfies readonly AppointmentStatus[];

/** Allowed status transitions. Terminal statuses have no outgoing transitions. */
export const APPOINTMENT_TRANSITIONS: Readonly<Record<AppointmentStatus, readonly AppointmentStatus[]>> = {
  pending_deposit: ["confirmed", "cancelled"],
  confirmed: ["cancelled", "completed", "no_show"],
  cancelled: [],
  completed: [],
  no_show: [],
};

export const CHANNELS = ["dashboard", "whatsapp", "voice"] as const;
export type Channel = (typeof CHANNELS)[number];

/**
 * Appointment reason categories per vertical. Fixed lists, never free text: for clinics and dentists this
 * keeps medical details out of the database (data minimisation, Organic Law 2004-63).
 */
export const REASON_CATEGORIES = {
  clinic: ["consultation", "follow_up", "other"],
  dentist: ["checkup", "cleaning", "treatment", "orthodontics", "emergency", "other"],
  salon: ["haircut", "coloring", "nails", "skin_care", "hair_removal", "makeup", "other"],
  garage: ["maintenance", "repair", "inspection", "other"],
  gym: ["session", "assessment", "other"],
} as const satisfies Record<BusinessType, readonly string[]>;
export type ReasonCategory = (typeof REASON_CATEGORIES)[BusinessType][number];

/** Cloud Functions region: same location as the Firestore database (europe-west1). */
export const FUNCTIONS_REGION = "europe-west1";

/** Default timezone for Tunisian businesses (IANA). */
export const DEFAULT_TIMEZONE = "Africa/Tunis";

/** Slot lock granularity in minutes. Durations, buffers and start times must be multiples of it. */
export const LOCK_UNIT_MIN = 5;

/** Money is stored as integer millimes: 1 TND = 1000 millimes. */
export const MILLIMES_PER_DINAR = 1000;

/** ISO weekday numbers, 1 = Monday … 7 = Sunday (Luxon convention). */
export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
export type Weekday = (typeof WEEKDAYS)[number];

/**
 * Businesses one account may belong to (any role). Roles are mirrored in the `r` custom claim, and custom claims
 * are limited to 1000 bytes (https://firebase.google.com/docs/auth/admin/custom-claims).
 */
export const MAX_MEMBERSHIPS_PER_USER = 10;

/** How long a staff invitation link stays valid. */
export const INVITATION_TTL_DAYS = 7;
