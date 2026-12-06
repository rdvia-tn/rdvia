import { describe, expect, it } from "vitest";
import { isE164, maskPhone, normalizePhone } from "./phone.js";

describe("normalizePhone", () => {
  it.each([
    ["+216 20 123 456", "+21620123456"],
    ["20123456", "+21620123456"],
    ["20.123.456", "+21620123456"],
    ["0021620123456", "+21620123456"],
    ["+33 6 12 34 56 78", "+33612345678"],
    ["(+216) 98-765-432", "+21698765432"],
  ])("%s → %s", (input, expected) => {
    expect(normalizePhone(input)).toBe(expected);
  });

  it.each(["", "abc", "1234567", "+0123456789", "+1234567890123456", "2012345"])("rejects %j", (input) => {
    expect(normalizePhone(input)).toBeNull();
  });
});

describe("isE164 / maskPhone", () => {
  it("validates", () => {
    expect(isE164("+21620123456")).toBe(true);
    expect(isE164("21620123456")).toBe(false);
  });
  it("masks all but prefix and last two digits", () => {
    expect(maskPhone("+21620123456")).toBe("+216******56");
    expect(maskPhone("nope")).toBe("***");
  });
});
