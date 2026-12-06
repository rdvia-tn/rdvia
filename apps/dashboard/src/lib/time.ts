import type { WeeklyHours } from "@rdvia/shared";
import { DateTime } from "luxon";

export type AgendaView = "day" | "week";

/** Today's local date (YYYY-MM-DD) in a timezone. */
export function todayIn(zone: string, now: number = Date.now()): string {
  return DateTime.fromMillis(now, { zone }).toISODate() ?? "";
}

export function addDays(date: string, days: number): string {
  return DateTime.fromISO(date).plus({ days }).toISODate() ?? date;
}

/** ISO weekday of a local date, 1 = Monday … 7 = Sunday. */
export function weekdayOf(date: string): number {
  return DateTime.fromISO(date).weekday;
}

/** Dates shown by a view: the day itself, or Monday to Sunday of its week. */
export function viewDates(view: AgendaView, anchor: string): string[] {
  if (view === "day") return [anchor];
  const monday = addDays(anchor, 1 - weekdayOf(anchor));
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

/** Instant range [start of first date, start of the day after the last date) in the business timezone. */
export function instantRange(dates: readonly string[], zone: string): { start: number; end: number } {
  const first = dates[0];
  const last = dates[dates.length - 1];
  if (!first || !last) throw new RangeError("no dates");
  return {
    start: DateTime.fromISO(first, { zone }).startOf("day").toMillis(),
    end: DateTime.fromISO(last, { zone }).startOf("day").plus({ days: 1 }).toMillis(),
  };
}

/** Local date and minutes since local midnight of an instant. */
export function localParts(instant: number, zone: string): { date: string; minutes: number } {
  const dt = DateTime.fromMillis(instant, { zone });
  return { date: dt.toISODate() ?? "", minutes: dt.hour * 60 + dt.minute };
}

export function formatTime(instant: number, zone: string, locale: string): string {
  return DateTime.fromMillis(instant, { zone }).setLocale(locale).toLocaleString(DateTime.TIME_24_SIMPLE);
}

/** Short weekday and date, e.g. "lun. 7 déc." */
export function formatDay(date: string, locale: string): string {
  return DateTime.fromISO(date).setLocale(locale).toLocaleString({ weekday: "short", day: "numeric", month: "short" });
}

/** Long date for headings, e.g. "Monday 7 December 2026". */
export function formatLongDate(date: string, locale: string): string {
  return DateTime.fromISO(date)
    .setLocale(locale)
    .toLocaleString({ weekday: "long", day: "numeric", month: "long", year: "numeric" });
}

const toMinutes = (t: string): number => {
  const [h, m] = t.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

/**
 * Vertical range of the agenda grid in minutes since midnight: from the earliest opening to the latest closing
 * over the shown dates (whole hours), widened to include any appointment outside them. Default 08:00–20:00.
 */
export function gridBounds(
  hours: WeeklyHours,
  dates: readonly string[],
  extra: readonly { start: number; end: number }[] = [],
): { start: number; end: number } {
  const ranges = dates.flatMap((d) => hours[String(weekdayOf(d)) as keyof WeeklyHours] ?? []);
  const starts = [...ranges.map((r) => toMinutes(r.start)), ...extra.map((e) => e.start)];
  const ends = [...ranges.map((r) => toMinutes(r.end)), ...extra.map((e) => e.end)];
  if (starts.length === 0) return { start: 8 * 60, end: 20 * 60 };
  const start = Math.floor(Math.min(...starts) / 60) * 60;
  const end = Math.min(24 * 60, Math.ceil(Math.max(...ends) / 60) * 60);
  return { start, end: Math.max(end, start + 60) };
}
