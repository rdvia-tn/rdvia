import { describe, expect, it } from "vitest";
import { isWrongPassword, nameMatches } from "./logic";

describe("account logic", () => {
  it("recognises wrong-password errors from Firebase Auth", () => {
    expect(isWrongPassword({ code: "auth/wrong-password" })).toBe(true);
    expect(isWrongPassword({ code: "auth/invalid-credential" })).toBe(true);
    expect(isWrongPassword({ code: "auth/network-request-failed" })).toBe(false);
    expect(isWrongPassword(new Error("x"))).toBe(false);
    expect(isWrongPassword(null)).toBe(false);
  });

  it("matches the business name like the server does", () => {
    expect(nameMatches("  cabinet el menzah ", "Cabinet El Menzah")).toBe(true);
    expect(nameMatches("Cabinet", "Cabinet El Menzah")).toBe(false);
  });
});
