import { DateTime } from "luxon";

/** Today's local date (YYYY-MM-DD) in a time zone. */
export function todayIn(zone: string, now: number = Date.now()): string {
  return DateTime.fromMillis(now, { zone }).toISODate() ?? "";
}

export function addDays(date: string, days: number): string {
  return DateTime.fromISO(date).plus({ days }).toISODate() ?? date;
}

/** Instant range [start of the day, start of the next day) of a local date in the business time zone. */
export function dayRange(date: string, zone: string): { start: number; end: number } {
  const start = DateTime.fromISO(date, { zone }).startOf("day");
  return { start: start.toMillis(), end: start.plus({ days: 1 }).toMillis() };
}

/** Local date of an instant in a time zone. */
export function dateOf(instant: number, zone: string): string {
  return DateTime.fromMillis(instant, { zone }).toISODate() ?? "";
}

/** 24-hour time, e.g. "09:30". */
export function formatTime(instant: number, zone: string, locale: string): string {
  return DateTime.fromMillis(instant, { zone }).setLocale(locale).toLocaleString(DateTime.TIME_24_SIMPLE);
}

/** Long date for headings, e.g. "Monday 7 December". */
export function formatLongDate(date: string, locale: string): string {
  return DateTime.fromISO(date).setLocale(locale).toLocaleString({ weekday: "long", day: "numeric", month: "long" });
}

/** Short date and time for lists, e.g. "7 Dec, 14:05". */
export function formatStamp(instant: number, zone: string, locale: string): string {
  return DateTime.fromMillis(instant, { zone })
    .setLocale(locale)
    .toLocaleString({ day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
}
