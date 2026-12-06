import { DateTime } from "luxon";
import { LOCK_UNIT_MIN, type LocalInterval, type WeeklyHours, type Weekday } from "@rdvia/shared";

const MINUTE = 60_000;

/** Half-open instant interval [start, end) in epoch milliseconds. */
export interface Interval {
  start: number;
  end: number;
}

export interface StaffSchedule {
  id: string;
  serviceIds: readonly string[];
  /** Own weekly hours; `null` = business opening hours. Always intersected with the business hours of the day. */
  hours: WeeklyHours | null;
  active: boolean;
}

export interface DateException {
  from: string;
  to: string;
  closed: boolean;
  intervals: readonly LocalInterval[];
}

/** Time a staff member is already taken (an active appointment, from its start to its `blockedUntil`). */
export interface BusyInterval extends Interval {
  staffId: string;
}

export interface ScheduleContext {
  /** IANA timezone of the business, e.g. `Africa/Tunis`. */
  timezone: string;
  openingHours: WeeklyHours;
  exceptions: readonly DateException[];
  staff: readonly StaffSchedule[];
  busy: readonly BusyInterval[];
}

export interface ServiceSpec {
  id: string;
  durationMin: number;
  bufferMin: number;
  active: boolean;
}

export interface BookingPolicy {
  slotStepMin: number;
  minNoticeMin: number;
  maxDaysAhead: number;
  /** Current time (epoch ms). Injected so the engine stays pure and testable. */
  now: number;
  /** Apply client limits (minimum notice, booking horizon). Staff bookings from the dashboard skip them. */
  applyClientLimits: boolean;
}

export interface Slot {
  staffId: string;
  start: number;
  /** End of the service (without buffer). */
  end: number;
}

export type BookingRejection =
  | "inactive"
  | "staff_cannot_perform"
  | "misaligned"
  | "too_soon"
  | "too_far"
  | "closed"
  | "outside_hours"
  | "slot_unavailable";

export type BookingCheck =
  { ok: true; start: number; end: number; blockedUntil: number } | { ok: false; reason: BookingRejection };

// ---------- calendar helpers ----------

function toMinutes(t: string): number {
  const [h, m] = t.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

/** Instant of a local wall-clock time on a local date. `24:00` is the start of the next day. */
function localInstant(date: string, time: string, zone: string): number {
  const day = DateTime.fromISO(date, { zone });
  if (!day.isValid) throw new RangeError(`invalid date ${date}`);
  if (time === "24:00") return day.plus({ days: 1 }).startOf("day").toMillis();
  const mins = toMinutes(time);
  return day.set({ hour: Math.floor(mins / 60), minute: mins % 60, second: 0, millisecond: 0 }).toMillis();
}

function toInstants(date: string, intervals: readonly LocalInterval[], zone: string): Interval[] {
  return intervals
    .map((i) => ({ start: localInstant(date, i.start, zone), end: localInstant(date, i.end, zone) }))
    .filter((i) => i.start < i.end)
    .sort((a, b) => a.start - b.start);
}

function weekdayOf(date: string, zone: string): Weekday {
  return DateTime.fromISO(date, { zone }).weekday as Weekday;
}

function dayIntervals(hours: WeeklyHours, weekday: Weekday): readonly LocalInterval[] {
  return hours[String(weekday) as keyof WeeklyHours] ?? [];
}

/** Intersection of two sorted interval lists. */
export function intersect(a: readonly Interval[], b: readonly Interval[]): Interval[] {
  const out: Interval[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const x = a[i];
    const y = b[j];
    if (!x || !y) break;
    const start = Math.max(x.start, y.start);
    const end = Math.min(x.end, y.end);
    if (start < end) out.push({ start, end });
    if (x.end < y.end) i++;
    else j++;
  }
  return out;
}

export function overlaps(a: Interval, b: Interval): boolean {
  return a.start < b.end && b.start < a.end;
}

/** Local calendar date (YYYY-MM-DD) of an instant in a zone. */
export function localDate(instant: number, zone: string): string {
  return DateTime.fromMillis(instant, { zone }).toISODate() ?? "";
}

/**
 * Exception that applies to a date: any closure wins; otherwise the special-hours exception that starts
 * latest (the most specific one, e.g. a one-day exception inside the Ramadan range).
 */
export function exceptionFor(date: string, exceptions: readonly DateException[]): DateException | undefined {
  const covering = exceptions.filter((e) => e.from <= date && date <= e.to);
  return covering.find((e) => e.closed) ?? [...covering].sort((a, b) => b.from.localeCompare(a.from))[0];
}

/** Business opening intervals on a local date, after exceptions. */
export function businessIntervals(ctx: ScheduleContext, date: string): Interval[] {
  const exception = exceptionFor(date, ctx.exceptions);
  if (exception) return exception.closed ? [] : toInstants(date, exception.intervals, ctx.timezone);
  return toInstants(date, dayIntervals(ctx.openingHours, weekdayOf(date, ctx.timezone)), ctx.timezone);
}

/** Working intervals of a staff member on a local date: own hours (if any) capped by business hours. */
export function staffIntervals(ctx: ScheduleContext, staff: StaffSchedule, date: string): Interval[] {
  const business = businessIntervals(ctx, date);
  if (!staff.hours) return business;
  const own = toInstants(date, dayIntervals(staff.hours, weekdayOf(date, ctx.timezone)), ctx.timezone);
  return intersect(own, business);
}

// ---------- booking rules ----------

function isAligned(instant: number): boolean {
  return instant % (LOCK_UNIT_MIN * MINUTE) === 0;
}

function horizonEnd(policy: BookingPolicy, zone: string): number {
  // Bookable through the end of the local day `maxDaysAhead` days from today.
  return DateTime.fromMillis(policy.now, { zone })
    .startOf("day")
    .plus({ days: policy.maxDaysAhead + 1 })
    .toMillis();
}

function timingRejection(start: number, policy: BookingPolicy, zone: string): BookingRejection | null {
  if (start < policy.now) return "too_soon";
  if (!policy.applyClientLimits) return null;
  if (start < policy.now + policy.minNoticeMin * MINUTE) return "too_soon";
  if (start >= horizonEnd(policy, zone)) return "too_far";
  return null;
}

/**
 * Validate one booking request against opening hours, exceptions, staff hours, existing bookings and the
 * policy. Overlaps are also guarded transactionally by slot locks on the server; this check gives the
 * precise reason to the caller.
 */
export function checkBooking(
  ctx: ScheduleContext,
  service: ServiceSpec,
  policy: BookingPolicy,
  request: { staffId: string; start: number },
): BookingCheck {
  const staff = ctx.staff.find((s) => s.id === request.staffId);
  if (!service.active || !staff?.active) return { ok: false, reason: "inactive" };
  if (!staff.serviceIds.includes(service.id)) return { ok: false, reason: "staff_cannot_perform" };
  if (!isAligned(request.start)) return { ok: false, reason: "misaligned" };

  const timing = timingRejection(request.start, policy, ctx.timezone);
  if (timing) return { ok: false, reason: timing };

  const start = request.start;
  const end = start + service.durationMin * MINUTE;
  const blockedUntil = end + service.bufferMin * MINUTE;

  const working = staffIntervals(ctx, staff, localDate(start, ctx.timezone));
  if (working.length === 0) return { ok: false, reason: "closed" };
  if (!working.some((w) => w.start <= start && end <= w.end)) return { ok: false, reason: "outside_hours" };

  const conflict = ctx.busy.some((b) => b.staffId === staff.id && overlaps(b, { start, end: blockedUntil }));
  if (conflict) return { ok: false, reason: "slot_unavailable" };

  return { ok: true, start, end, blockedUntil };
}

/**
 * Free slots for a service on a local date. Candidates start at each working interval's start and step by
 * `slotStepMin`; the service (without buffer) must end within the interval, and service + buffer must not
 * overlap an existing booking. Sorted by start time, then staff id.
 */
export function getAvailableSlots(
  ctx: ScheduleContext,
  service: ServiceSpec,
  policy: BookingPolicy,
  date: string,
  staffId?: string,
): Slot[] {
  if (!service.active) return [];
  const step = policy.slotStepMin * MINUTE;
  const duration = service.durationMin * MINUTE;
  const blocked = duration + service.bufferMin * MINUTE;
  const slots: Slot[] = [];

  for (const staff of ctx.staff) {
    if (staffId && staff.id !== staffId) continue;
    if (!staff.active || !staff.serviceIds.includes(service.id)) continue;
    const busy = ctx.busy.filter((b) => b.staffId === staff.id);

    for (const w of staffIntervals(ctx, staff, date)) {
      for (let start = w.start; start + duration <= w.end; start += step) {
        if (timingRejection(start, policy, ctx.timezone)) continue;
        const candidate = { start, end: start + blocked };
        if (busy.some((b) => overlaps(b, candidate))) continue;
        slots.push({ staffId: staff.id, start, end: start + duration });
      }
    }
  }
  return slots.sort((a, b) => a.start - b.start || a.staffId.localeCompare(b.staffId));
}

/**
 * Slot lock document ids for a staff member over [start, blockedUntil): one per lock unit, keyed in UTC so
 * they never depend on timezone or DST. Creating them in the booking transaction makes two overlapping
 * bookings for the same staff member conflict.
 */
export function lockIds(staffId: string, start: number, blockedUntil: number): string[] {
  if (!isAligned(start) || !isAligned(blockedUntil) || blockedUntil <= start) {
    throw new RangeError("lock range must be aligned and non-empty");
  }
  const ids: string[] = [];
  for (let t = start; t < blockedUntil; t += LOCK_UNIT_MIN * MINUTE) {
    ids.push(`${staffId}_${DateTime.fromMillis(t, { zone: "utc" }).toFormat("yyyyMMddHHmm")}`);
  }
  return ids;
}

/** Instant range [start of day, start of next day) of a local date, for querying a day's bookings. */
export function dayRange(date: string, zone: string): Interval {
  const day = DateTime.fromISO(date, { zone }).startOf("day");
  if (!day.isValid) throw new RangeError(`invalid date ${date}`);
  return { start: day.toMillis(), end: day.plus({ days: 1 }).toMillis() };
}
