import { addDays, dateOf, dayRange, todayIn } from "./time";

describe("time", () => {
  it("takes today and day ranges in the business time zone", () => {
    // 23:30 UTC on 6 Dec is already 7 Dec in Tunis (UTC+1).
    const instant = Date.UTC(2026, 11, 6, 23, 30);
    expect(todayIn("Africa/Tunis", instant)).toBe("2026-12-07");
    expect(dateOf(instant, "Africa/Tunis")).toBe("2026-12-07");
    expect(dayRange("2026-12-07", "Africa/Tunis")).toEqual({
      start: Date.UTC(2026, 11, 6, 23),
      end: Date.UTC(2026, 11, 7, 23),
    });
  });
  it("moves across months", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
});
