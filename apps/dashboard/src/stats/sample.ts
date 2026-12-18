import { APPOINTMENT_STATUSES, CHANNELS, MILLIMES_PER_DINAR } from "@rdvia/shared";
import { DateTime } from "luxon";
import { STATS_SOURCES, type BusinessStats } from "./logic";

/**
 * SAMPLE DATA, until the backend `business.stats` command exists (issue #29). The page shows a banner whenever it
 * uses this. Deterministic for a given period, so the screen is stable between reloads and in tests.
 */

/** Split `total` into whole parts in the given proportions; the parts always add up to `total`. */
function split<K extends string>(total: number, weights: Readonly<Record<K, number>>): Record<K, number> {
  const keys = Object.keys(weights) as K[];
  const sum = keys.reduce((acc, k) => acc + weights[k], 0);
  const raw = keys.map((k) => ({ k, exact: (total * weights[k]) / sum }));
  const out = Object.fromEntries(raw.map(({ k, exact }) => [k, Math.floor(exact)])) as Record<K, number>;
  let left = total - raw.reduce((acc, { k }) => acc + out[k], 0);
  // Largest remainders first.
  for (const { k } of raw.toSorted((a, b) => (b.exact % 1) - (a.exact % 1))) {
    if (left <= 0) break;
    out[k] += 1;
    left -= 1;
  }
  return out;
}

/** Small stable hash of a string (not for security: only to vary the sample numbers per period). */
function hash(text: string): number {
  let h = 7;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) % 9973;
  return h;
}

export function sampleStats(from: string, to: string): BusinessStats {
  const days = Math.max(1, Math.round(DateTime.fromISO(to).diff(DateTime.fromISO(from), "days").days) + 1);
  const total = Math.round(days * (2 + (hash(`${from}|${to}`) % 10) / 10));

  const byStatus = split(total, { pending_deposit: 5, confirmed: 25, cancelled: 10, completed: 50, no_show: 10 });
  const byChannel = split(total, { dashboard: 30, whatsapp: 50, voice: 20 });
  const bySource = split(total, { ai: 55, member: 35, client: 10 });
  const outcomes = byStatus.completed + byStatus.no_show;
  const requested = Math.round(total * 0.2);
  const paid = Math.round(requested * 0.8);

  // Same key order as the shared constants, so the page lists them the same way everywhere.
  return {
    from,
    to,
    appointments: {
      total,
      byStatus: Object.fromEntries(APPOINTMENT_STATUSES.map((s) => [s, byStatus[s]])) as typeof byStatus,
      byChannel: Object.fromEntries(CHANNELS.map((c) => [c, byChannel[c]])) as typeof byChannel,
      bySource: Object.fromEntries(STATS_SOURCES.map((s) => [s, bySource[s]])) as typeof bySource,
    },
    attendance: {
      completed: byStatus.completed,
      noShows: byStatus.no_show,
      noShowRate: outcomes === 0 ? null : byStatus.no_show / outcomes,
    },
    deposits: { requested, paid, collectedMillimes: paid * 20 * MILLIMES_PER_DINAR },
  };
}
