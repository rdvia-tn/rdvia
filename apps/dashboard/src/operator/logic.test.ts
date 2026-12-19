import type { OperatorBusinessView, OperatorUserView } from "@rdvia/shared";
import { describe, expect, it } from "vitest";
import { businessNames, matchesUser } from "./logic";

const business = (businessId: string, name: string): OperatorBusinessView => ({
  businessId,
  name,
  type: "salon",
  defaultLanguage: "fr",
  phone: null,
  onboarded: true,
  createdAt: "2026-12-01T09:00:00.000Z",
  owner: { uid: "u1", email: "owner@example.tn" },
  members: 1,
  subscription: null,
});
const user = (over: Partial<OperatorUserView>): OperatorUserView => ({
  uid: "u1",
  email: "amina@example.tn",
  name: "Amina Trabelsi",
  providers: ["password"],
  createdAt: null,
  lastSignInAt: null,
  disabled: false,
  operator: false,
  memberships: [{ businessId: "b1", role: "owner" }],
  ...over,
});
const names = businessNames([business("b1", "Salon Yasmine"), business("b2", "Garage Central")]);

describe("businessNames", () => {
  it("maps each business id to its name", () => {
    expect(names.get("b1")).toBe("Salon Yasmine");
    expect(names.get("missing")).toBeUndefined();
  });
});

describe("matchesUser", () => {
  it("matches everyone when nothing is typed", () => {
    expect(matchesUser(user({}), names, "")).toBe(true);
    expect(matchesUser(user({}), names, "   ")).toBe(true);
  });
  it("matches part of the name or the email, whatever the case", () => {
    expect(matchesUser(user({}), names, "trab")).toBe(true);
    expect(matchesUser(user({}), names, "AMINA@")).toBe(true);
    expect(matchesUser(user({}), names, "karim")).toBe(false);
  });
  it("matches the name of a business the account belongs to", () => {
    expect(matchesUser(user({}), names, "yasmine")).toBe(true);
    expect(matchesUser(user({}), names, "garage")).toBe(false);
  });
  it("copes with an account that has no name, email or business", () => {
    const bare = user({ name: null, email: null, memberships: [] });
    expect(matchesUser(bare, names, "a")).toBe(false);
    expect(matchesUser(bare, names, "")).toBe(true);
  });
});
