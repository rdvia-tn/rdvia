import { describe, expect, it } from "vitest";
import { barWidth, isEmptyStats, MAX_PERIOD_DAYS, periodError, presetRange } from "./logic";
import { sampleStats } from "./sample";

describe("presetRange", () => {
  it("covers this month up to today", () => {
    expect(presetRange("thisMonth", "2026-12-15")).toEqual({ from: "2026-12-01", to: "2026-12-15" });
  });

  it("covers the whole previous month, also across a year", () => {
    expect(presetRange("lastMonth", "2026-12-15")).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(presetRange("lastMonth", "2027-01-10")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
  });

  it("ends today and includes it in the 30 and 90 day windows", () => {
    expect(presetRange("last30", "2026-12-15")).toEqual({ from: "2026-11-16", to: "2026-12-15" });
    expect(presetRange("last90", "2026-12-15")).toEqual({ from: "2026-09-17", to: "2026-12-15" });
  });
});

describe("periodError", () => {
  it("accepts a normal period and a single day", () => {
    expect(periodError("2026-12-01", "2026-12-31")).toBeNull();
    expect(periodError("2026-12-15", "2026-12-15")).toBeNull();
  });

  it("asks for both dates", () => {
    expect(periodError("", "2026-12-31")).toBe("missing");
    expect(periodError("2026-12-01", "")).toBe("missing");
    expect(periodError("not-a-date", "2026-12-31")).toBe("missing");
  });

  it("refuses a start after the end", () => {
    expect(periodError("2026-12-20", "2026-12-10")).toBe("order");
  });

  it("allows 366 days, both dates included, and refuses one more", () => {
    expect(MAX_PERIOD_DAYS).toBe(366);
    expect(periodError("2026-01-01", "2027-01-01")).toBeNull();
    expect(periodError("2026-01-01", "2027-01-02")).toBe("tooLong");
  });
});

describe("barWidth", () => {
  it("scales to the longest bar", () => {
    expect(barWidth(50, 100)).toBe(50);
    expect(barWidth(100, 100)).toBe(100);
  });

  it("shows a sliver for a small non-zero value and nothing for zero", () => {
    expect(barWidth(1, 1000)).toBe(2);
    expect(barWidth(0, 1000)).toBe(0);
    expect(barWidth(5, 0)).toBe(0);
  });
});

describe("sampleStats", () => {
  const stats = sampleStats("2026-11-16", "2026-12-15");
  const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);

  it("is the same for the same period", () => {
    expect(sampleStats("2026-11-16", "2026-12-15")).toEqual(stats);
  });

  it("adds up: every breakdown sums to the total", () => {
    expect(stats.appointments.total).toBeGreaterThan(0);
    expect(sum(stats.appointments.byStatus)).toBe(stats.appointments.total);
    expect(sum(stats.appointments.byChannel)).toBe(stats.appointments.total);
    expect(sum(stats.appointments.bySource)).toBe(stats.appointments.total);
  });

  it("computes the no-show rate from completed and no-shows only", () => {
    const { completed, noShows, noShowRate } = stats.attendance;
    expect(completed).toBe(stats.appointments.byStatus.completed);
    expect(noShows).toBe(stats.appointments.byStatus.no_show);
    expect(noShowRate).toBeCloseTo(noShows / (completed + noShows));
  });

  it("never reports more deposits paid than requested", () => {
    expect(stats.deposits.paid).toBeLessThanOrEqual(stats.deposits.requested);
  });
});

describe("isEmptyStats", () => {
  it("is empty only with no appointment and no deposit asked", () => {
    const base = sampleStats("2026-12-01", "2026-12-31");
    expect(isEmptyStats(base)).toBe(false);
    const empty = {
      ...base,
      appointments: { ...base.appointments, total: 0 },
      deposits: { ...base.deposits, requested: 0 },
    };
    expect(isEmptyStats(empty)).toBe(true);
    expect(isEmptyStats({ ...empty, deposits: { ...empty.deposits, requested: 1 } })).toBe(false);
  });
});
