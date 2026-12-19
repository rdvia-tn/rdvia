import type { AppointmentStatus, Channel } from "@rdvia/shared";
import { DateTime } from "luxon";
import { addDays } from "../lib/time";

/** Who made the booking, as the stats command reports it: `createdBy` is the assistant, a team member or the client. */
export const STATS_SOURCES = ["ai", "member", "client"] as const;
export type StatsSource = (typeof STATS_SOURCES)[number];

/**
 * What the stats page shows for a period. This is the contract proposed on issue #29 for the `business.stats`
 * command: counts and sums only, no personal data.
 */
export interface BusinessStats {
  /** The period, as local dates in the business time zone, both included. */
  from: string;
  to: string;
  appointments: {
    /** Appointments starting in the period, whatever their status. */
    total: number;
    byStatus: Record<AppointmentStatus, number>;
    byChannel: Record<Channel, number>;
    bySource: Record<StatsSource, number>;
  };
  /** `noShowRate` is no-shows over (completed + no-shows): null when there is neither yet. */
  attendance: { completed: number; noShows: number; noShowRate: number | null };
  deposits: { requested: number; paid: number; collectedMillimes: number };
}

export const PERIOD_PRESETS = ["thisMonth", "lastMonth", "last30", "last90"] as const;
export type PeriodPreset = (typeof PERIOD_PRESETS)[number];

/** Longest period the stats command accepts (inclusive of both dates). */
export const MAX_PERIOD_DAYS = 366;

const isoOr = (date: DateTime, fallback: string): string => date.toISODate() ?? fallback;

/** The dates of a preset period, ending today (or at the end of last month), as local dates. */
export function presetRange(preset: PeriodPreset, today: string): { from: string; to: string } {
  const now = DateTime.fromISO(today);
  switch (preset) {
    case "thisMonth":
      return { from: isoOr(now.startOf("month"), today), to: today };
    case "lastMonth": {
      const month = now.minus({ months: 1 });
      return { from: isoOr(month.startOf("month"), today), to: isoOr(month.endOf("month"), today) };
    }
    case "last30":
      return { from: addDays(today, -29), to: today };
    case "last90":
      return { from: addDays(today, -89), to: today };
  }
}

export type PeriodError = "missing" | "order" | "tooLong";

/** Why a pair of dates cannot be asked for, or null when it can. */
export function periodError(from: string, to: string): PeriodError | null {
  const start = DateTime.fromISO(from);
  const end = DateTime.fromISO(to);
  if (!from || !to || !start.isValid || !end.isValid) return "missing";
  if (start > end) return "order";
  // Whole days: a daylight-saving change makes a local day 23 or 25 hours.
  const days = Math.round(end.diff(start, "days").days) + 1;
  return days > MAX_PERIOD_DAYS ? "tooLong" : null;
}

/** Width of a bar in percent of the longest one. A non-zero value always shows a sliver, zero shows none. */
export function barWidth(value: number, max: number): number {
  if (max <= 0 || value <= 0) return 0;
  return Math.max(2, Math.round((value / max) * 100));
}

/** Nothing to show: no appointment and no deposit asked in the period. */
export function isEmptyStats(stats: BusinessStats): boolean {
  return stats.appointments.total === 0 && stats.deposits.requested === 0;
}
