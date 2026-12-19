import { describe, expect, it } from "vitest";
import { periodAt } from "./HomeScene";

describe("periodAt", () => {
  // 2026-12-19 in Tunis (UTC+1, no daylight saving).
  const at = (hourUtc: number) => Date.UTC(2026, 11, 19, hourUtc, 30);

  it("follows the hour in the business's time zone", () => {
    expect(periodAt(at(4), "Africa/Tunis")).toBe("morning"); // 05:30
    expect(periodAt(at(10), "Africa/Tunis")).toBe("morning"); // 11:30
    expect(periodAt(at(11), "Africa/Tunis")).toBe("afternoon"); // 12:30
    expect(periodAt(at(17), "Africa/Tunis")).toBe("evening"); // 18:30
    expect(periodAt(at(21), "Africa/Tunis")).toBe("night"); // 22:30
    expect(periodAt(at(3), "Africa/Tunis")).toBe("night"); // 04:30
  });

  it("uses the business's zone, not the device's", () => {
    expect(periodAt(at(10), "Asia/Tokyo")).toBe("evening"); // 19:30 in Tokyo, 11:30 in Tunis
    expect(periodAt(at(13), "Asia/Tokyo")).toBe("night"); // 22:30
  });
});
