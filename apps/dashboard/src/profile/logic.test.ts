import { describe, expect, it } from "vitest";
import {
  authErrorKey,
  cleanName,
  formatAccountDate,
  isWeakPassword,
  passwordProblem,
  shownName,
  signInMethods,
} from "./logic";

describe("cleanName", () => {
  it("trims and keeps single spaces", () => {
    expect(cleanName("  Yasmine   Ben  Salah ")).toBe("Yasmine Ben Salah");
    expect(cleanName("   ")).toBe("");
  });
});

describe("shownName", () => {
  it("is the name when there is one", () => {
    expect(shownName({ displayName: "Yasmine", email: "y@example.test" })).toBe("Yasmine");
  });
  it("falls back to the email", () => {
    expect(shownName({ displayName: null, email: "y@example.test" })).toBe("y@example.test");
    expect(shownName({ displayName: "  ", email: "y@example.test" })).toBe("y@example.test");
    expect(shownName({ displayName: null, email: null })).toBe("");
  });
});

describe("signInMethods", () => {
  it("lists password and Google, password first", () => {
    expect(signInMethods({ providerData: [{ providerId: "google.com" }, { providerId: "password" }] })).toEqual([
      "password",
      "google",
    ]);
    expect(signInMethods({ providerData: [{ providerId: "google.com" }] })).toEqual(["google"]);
    expect(signInMethods({ providerData: [] })).toEqual([]);
  });
});

describe("passwordProblem", () => {
  it("wants the minimum length first", () => {
    expect(passwordProblem("old-secret", "short", "short", 8)).toBe("weak");
  });
  it("wants the new password typed twice the same", () => {
    expect(passwordProblem("old-secret", "new-secret-1", "new-secret-2", 8)).toBe("mismatch");
  });
  it("refuses the current password again", () => {
    expect(passwordProblem("old-secret", "old-secret", "old-secret", 8)).toBe("same");
  });
  it("accepts a new, long enough password", () => {
    expect(passwordProblem("old-secret", "new-secret-1", "new-secret-1", 8)).toBeNull();
  });
});

describe("formatAccountDate", () => {
  it("formats Firebase's date text", () => {
    expect(formatAccountDate("Thu, 17 Dec 2026 10:00:00 GMT", "en")).toBe("December 17, 2026");
    expect(formatAccountDate("Thu, 17 Dec 2026 10:00:00 GMT", "fr")).toBe("17 décembre 2026");
  });
  it("is null without a date", () => {
    expect(formatAccountDate(undefined, "en")).toBeNull();
    expect(formatAccountDate("not a date", "en")).toBeNull();
  });
});

describe("authErrorKey", () => {
  it("names what the person can act on", () => {
    expect(authErrorKey({ code: "auth/network-request-failed" })).toBe("errors.network");
    expect(authErrorKey({ code: "auth/too-many-requests" })).toBe("errors.rateLimited");
  });
  it("is the general message for anything else", () => {
    expect(authErrorKey({ code: "auth/internal-error" })).toBe("errors.generic");
    expect(authErrorKey(new Error("boom"))).toBe("errors.generic");
    expect(authErrorKey(null)).toBe("errors.generic");
  });
});

describe("isWeakPassword", () => {
  it("is true only for Firebase's weak-password refusal", () => {
    expect(isWeakPassword({ code: "auth/weak-password" })).toBe(true);
    expect(isWeakPassword({ code: "auth/wrong-password" })).toBe(false);
    expect(isWeakPassword(undefined)).toBe(false);
  });
});
