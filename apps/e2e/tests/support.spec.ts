import { expect, test } from "@playwright/test";
import { bookableDay } from "./support";

// No browser here: the helpers the flows rely on, checked on fixed dates (the week of Monday 14 December 2026).
test.describe("bookableDay", () => {
  test("picks the day after tomorrow when it is a working day", () => {
    // Thursday 17 December: Saturday the 19th, in the current week.
    expect(bookableDay(new Date("2026-12-17T12:00:00Z"))).toEqual({ iso: "2026-12-19", weeksAhead: 0 });
  });

  test("skips Sunday, when the business is closed", () => {
    // Friday 18 December: Sunday the 20th is closed, so Monday the 21st, in the next week.
    expect(bookableDay(new Date("2026-12-18T12:00:00Z"))).toEqual({ iso: "2026-12-21", weeksAhead: 1 });
  });

  test("counts the days in Tunis time, not in the time zone of the machine", () => {
    // 23:30 UTC on Saturday the 19th is already Sunday the 20th in Tunis (UTC+1): Tuesday the 22nd.
    expect(bookableDay(new Date("2026-12-19T23:30:00Z"))).toEqual({ iso: "2026-12-22", weeksAhead: 1 });
  });
});
