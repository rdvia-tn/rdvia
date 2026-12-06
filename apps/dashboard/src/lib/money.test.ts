import { describe, expect, it } from "vitest";
import { formatMillimes, millimesToInput, parseDinars } from "./money";

describe("parseDinars", () => {
  it.each([
    ["25", 25_000],
    ["12.5", 12_500],
    ["12,500", 12_500],
    ["0.005", 5],
    ["1 250,750", 1_250_750],
    [" 7 ", 7_000],
    ["3.", 3_000],
  ])("%s → %d millimes", (input, expected) => {
    expect(parseDinars(input)).toBe(expected);
  });

  it.each(["", "abc", "-5", "1.2345", "1.2.3", "1e3"])("rejects %j", (input) => {
    expect(parseDinars(input)).toBeNull();
  });
});

describe("millimesToInput", () => {
  it("drops trailing zeros and round-trips", () => {
    expect(millimesToInput(25_000)).toBe("25");
    expect(millimesToInput(12_500)).toBe("12.5");
    expect(millimesToInput(5)).toBe("0.005");
    for (const m of [0, 1, 999, 1000, 123_456]) expect(parseDinars(millimesToInput(m))).toBe(m);
  });
});

describe("formatMillimes", () => {
  it("shows three decimals in every locale", () => {
    expect(formatMillimes(12_500, "fr-TN")).toMatch(/12,500/);
    expect(formatMillimes(12_500, "en-GB")).toMatch(/12\.500/);
    expect(formatMillimes(12_500, "ar-TN")).toMatch(/12[.,٫]500/);
  });
});
