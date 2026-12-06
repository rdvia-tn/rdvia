import { describe, expect, it } from "vitest";
import { validateException } from "./ExceptionsEditor";

describe("validateException", () => {
  it("accepts a closure and special hours, dropping intervals of a closure", () => {
    expect(
      validateException({
        label: "Aïd",
        from: "2027-03-20",
        to: "2027-03-21",
        closed: true,
        intervals: [{ start: "09:00", end: "12:00" }],
      }),
    ).toEqual({ ok: true, value: { label: "Aïd", from: "2027-03-20", to: "2027-03-21", closed: true, intervals: [] } });
    expect(
      validateException({
        label: "Ramadan",
        from: "2027-02-08",
        to: "2027-03-09",
        closed: false,
        intervals: [{ start: "09:00", end: "15:00" }],
      }).ok,
    ).toBe(true);
  });

  it("flags an empty label, reversed dates and special hours without hours", () => {
    const r = validateException({ label: " ", from: "2027-03-21", to: "2027-03-20", closed: false, intervals: [] });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.fields.has("label")).toBe(true);
      expect(r.fields.has("to")).toBe(true);
      expect(r.fields.has("intervals")).toBe(true);
    }
  });
});
