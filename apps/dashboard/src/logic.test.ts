import { describe, expect, it } from "vitest";
import type { Timestamp } from "firebase/firestore";
import { depositLine } from "./agenda/PaymentDetails";
import { rolesFromClaims } from "./auth/AuthProvider";
import { authErrorKey } from "./auth/LoginPage";
import { parseSupport, pickBusiness, type Service, type Staff } from "./business/BusinessProvider";
import { canBook, firstOpenStep } from "./onboarding/OnboardingPage";
import { draftFrom, parseDraft } from "./settings/ServicesEditor";

describe("roles from custom claims", () => {
  it("keeps valid roles only", () => {
    expect(rolesFromClaims({ r: { b1: "owner", b2: "staff", b3: "admin", b4: 1 } })).toEqual({
      b1: "owner",
      b2: "staff",
    });
    expect(rolesFromClaims({})).toEqual({});
    expect(rolesFromClaims({ r: "owner" })).toEqual({});
  });

  it("picks the saved business if still allowed, else the first", () => {
    expect(pickBusiness({ b: "owner", a: "staff" }, "b")).toBe("b");
    expect(pickBusiness({ b: "owner", a: "staff" }, "gone")).toBe("a");
    expect(pickBusiness({}, null)).toBeNull();
  });
});

describe("support session kept in the tab (ADR-0022)", () => {
  const now = 1_800_000_000_000;
  const session = { uid: "op1", businessId: "b1", name: "Salon Yasmine", expiresAt: now + 60_000 };

  it("is read back while it lasts", () => {
    expect(parseSupport(JSON.stringify(session), now)).toEqual(session);
    expect(parseSupport(JSON.stringify({ ...session, extra: true }), now)).toEqual(session);
  });
  it("is dropped once over", () => {
    expect(parseSupport(JSON.stringify(session), now + 60_000)).toBeNull();
  });
  it("is dropped when missing or damaged", () => {
    expect(parseSupport(null, now)).toBeNull();
    expect(parseSupport("", now)).toBeNull();
    expect(parseSupport("{not json", now)).toBeNull();
    expect(parseSupport("null", now)).toBeNull();
    expect(parseSupport(JSON.stringify({ ...session, uid: 1 }), now)).toBeNull();
    expect(parseSupport(JSON.stringify({ ...session, businessId: undefined }), now)).toBeNull();
    expect(parseSupport(JSON.stringify({ ...session, name: undefined }), now)).toBeNull();
    expect(parseSupport(JSON.stringify({ ...session, expiresAt: "later" }), now)).toBeNull();
  });
});

describe("auth errors", () => {
  it.each([
    ["auth/invalid-credential", "auth.errors.invalidCredentialsOrGoogle"],
    ["auth/user-disabled", "auth.errors.accountDisabled"],
    ["auth/email-already-in-use", "auth.errors.emailInUse"],
    ["auth/network-request-failed", "errors.network"],
    ["auth/whatever", "errors.generic"],
  ])("%s", (code, key) => {
    expect(authErrorKey({ code })).toBe(key);
  });
});

const service = (id: string, active = true) => ({ id, active }) as Service;
const member = (serviceIds: string[], active = true) => ({ id: "s", serviceIds, active }) as Staff;

describe("onboarding progress", () => {
  it("needs an active staff member offering an active service", () => {
    expect(canBook([service("a")], [member(["a"])])).toBe(true);
    expect(canBook([service("a", false)], [member(["a"])])).toBe(false);
    expect(canBook([service("a")], [member(["a"], false)])).toBe(false);
    expect(canBook([service("a")], [member(["b"])])).toBe(false);
  });

  it("resumes at the first step left to do", () => {
    expect(firstOpenStep(false, [], [])).toBe("profile");
    expect(firstOpenStep(true, [], [])).toBe("services");
    expect(firstOpenStep(true, [service("a")], [])).toBe("staff");
    expect(firstOpenStep(true, [service("a")], [member(["a"])])).toBe("hours");
  });
});

describe("service form", () => {
  const draft = { ...draftFrom(), names: { en: "", fr: "Détartrage", ar: "" }, price: "60" };

  it("builds a valid service from a draft", () => {
    expect(parseDraft({ ...draft, depositType: "fixed", depositAmount: "20" })).toEqual({
      ok: true,
      value: {
        name: { fr: "Détartrage" },
        durationMin: 30,
        bufferMin: 0,
        priceMillimes: 60_000,
        deposit: { type: "fixed", amountMillimes: 20_000 },
        active: true,
      },
    });
  });

  it("reports the invalid fields", () => {
    const result = parseDraft({ ...draft, names: { en: "", fr: " ", ar: "" }, duration: "7", price: "abc" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect([...result.fields].sort()).toEqual(["durationMin", "name", "priceMillimes"]);
    const deposit = parseDraft({ ...draft, depositType: "fixed", depositAmount: "100" }); // more than the price
    expect(deposit.ok ? [] : [...deposit.fields]).toEqual(["deposit"]);
  });
});

describe("deposit line", () => {
  const format = { money: (m: number) => `${String(m)} m`, time: () => "10:00" };
  const ts = (ms: number) => ({ toMillis: () => ms }) as unknown as Timestamp;
  it("says paid, awaiting with the hold end, or nothing", () => {
    expect(depositLine({ deposit: null }, format)).toBeNull();
    const deposit = { amountMillimes: 20000, holdUntil: ts(1), paymentId: null, paidAt: null };
    expect(depositLine({ deposit }, format)).toEqual({
      key: "appointment.depositAwaiting",
      amount: "20000 m",
      time: "10:00",
    });
    expect(depositLine({ deposit: { ...deposit, paidAt: ts(2) } }, format)).toMatchObject({
      key: "appointment.depositPaid",
    });
  });
});
