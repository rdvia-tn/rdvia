import { describe, expect, it } from "vitest";
import { addDays, formatTime, gridBounds, instantRange, localParts, todayIn, viewDates } from "./time";

const TZ = "Africa/Tunis"; // UTC+1, no DST

describe("dates", () => {
  it("adds days across months", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("returns the day, or Monday to Sunday of its week", () => {
    expect(viewDates("day", "2026-12-09")).toEqual(["2026-12-09"]);
    const week = viewDates("week", "2026-12-09"); // a Wednesday
    expect(week[0]).toBe("2026-12-07");
    expect(week[6]).toBe("2026-12-13");
    expect(viewDates("week", "2026-12-13")[0]).toBe("2026-12-07"); // Sunday belongs to the same week
  });

  it("knows today in the business timezone", () => {
    expect(todayIn(TZ, Date.parse("2026-12-06T23:30:00Z"))).toBe("2026-12-07"); // 00:30 in Tunis
  });
});

describe("instants", () => {
  it("covers whole local days", () => {
    const r = instantRange(["2026-12-07", "2026-12-08"], TZ);
    expect(new Date(r.start).toISOString()).toBe("2026-12-06T23:00:00.000Z");
    expect(new Date(r.end).toISOString()).toBe("2026-12-08T23:00:00.000Z");
  });

  it("rejects an empty list", () => {
    expect(() => instantRange([], TZ)).toThrow(RangeError);
  });

  it("splits an instant into local date and minutes", () => {
    expect(localParts(Date.parse("2026-12-07T08:30:00Z"), TZ)).toEqual({ date: "2026-12-07", minutes: 9 * 60 + 30 });
  });

  it("formats 24-hour times", () => {
    expect(formatTime(Date.parse("2026-12-07T13:05:00Z"), TZ, "en-GB")).toBe("14:05");
  });
});

describe("gridBounds", () => {
  const hours = {
    "1": [
      { start: "09:00", end: "13:00" },
      { start: "15:30", end: "19:15" },
    ],
    "6": [{ start: "08:30", end: "12:00" }],
  };

  it("spans the earliest opening to the latest closing in whole hours", () => {
    expect(gridBounds(hours, ["2026-12-07"])).toEqual({ start: 9 * 60, end: 20 * 60 });
    expect(gridBounds(hours, viewDates("week", "2026-12-07"))).toEqual({ start: 8 * 60, end: 20 * 60 });
  });

  it("widens to include appointments outside opening hours", () => {
    expect(gridBounds(hours, ["2026-12-07"], [{ start: 7 * 60 + 15, end: 8 * 60 }])).toEqual({
      start: 7 * 60,
      end: 20 * 60,
    });
  });

  it("defaults to 08:00–20:00 on closed days", () => {
    expect(gridBounds(hours, ["2026-12-13"])).toEqual({ start: 8 * 60, end: 20 * 60 });
  });
});
