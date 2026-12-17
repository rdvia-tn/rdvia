import { describe, expect, it } from "vitest";
import { confirmFailure, hasPassword, isWrongPassword, nameMatches } from "./logic";

describe("account logic", () => {
  it("recognises wrong-password errors from Firebase Auth", () => {
    expect(isWrongPassword({ code: "auth/wrong-password" })).toBe(true);
    expect(isWrongPassword({ code: "auth/invalid-credential" })).toBe(true);
    expect(isWrongPassword({ code: "auth/network-request-failed" })).toBe(false);
    expect(isWrongPassword(new Error("x"))).toBe(false);
    expect(isWrongPassword(null)).toBe(false);
  });

  it("knows an account created with Google has no password to ask for", () => {
    expect(hasPassword({ providerData: [{ providerId: "password" }] })).toBe(true);
    expect(hasPassword({ providerData: [{ providerId: "google.com" }, { providerId: "password" }] })).toBe(true);
    expect(hasPassword({ providerData: [{ providerId: "google.com" }] })).toBe(false);
  });

  it("tells a failed confirmation from a failed action", () => {
    expect(confirmFailure({ code: "auth/invalid-credential" })).toBe("wrongPassword");
    expect(confirmFailure({ code: "auth/user-mismatch" })).toBe("wrongGoogleAccount");
    expect(confirmFailure({ code: "auth/popup-blocked" })).toBe("popupBlocked");
    expect(confirmFailure({ code: "functions/permission-denied" })).toBeNull();
    expect(confirmFailure(new Error("x"))).toBeNull();
  });

  it("matches the business name like the server does", () => {
    expect(nameMatches("  cabinet el menzah ", "Cabinet El Menzah")).toBe(true);
    expect(nameMatches("Cabinet", "Cabinet El Menzah")).toBe(false);
  });
});
