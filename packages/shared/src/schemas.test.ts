import { describe, expect, it } from "vitest";
import { REASON_CATEGORIES, BUSINESS_TYPES } from "./constants.js";
import {
  businessSettingsSchema,
  DEFAULT_BUSINESS_SETTINGS,
  depositRuleSchema,
  effectiveSettings,
  exceptionInputSchema,
  localIntervalSchema,
  localizedTextSchema,
  reasonCategorySchema,
  serviceInputSchema,
  staffInputSchema,
  waitlistSignupSchema,
  weeklyHoursSchema,
} from "./schemas.js";
import { commandSchema, OWNER_ONLY_COMMANDS, PLATFORM_ADMIN_COMMANDS, SUPPORT_BLOCKED_COMMANDS } from "./commands.js";

const service = {
  name: { fr: "Détartrage" },
  durationMin: 30,
  bufferMin: 10,
  priceMillimes: 60_000,
  deposit: { type: "none" as const },
  active: true,
};

describe("localIntervalSchema", () => {
  it("accepts aligned intervals, including 24:00 as end", () => {
    expect(localIntervalSchema.safeParse({ start: "09:00", end: "13:30" }).success).toBe(true);
    expect(localIntervalSchema.safeParse({ start: "20:00", end: "24:00" }).success).toBe(true);
  });
  it.each([
    [{ start: "13:00", end: "09:00" }, "reversed"],
    [{ start: "09:00", end: "09:00" }, "empty"],
    [{ start: "09:02", end: "10:00" }, "misaligned"],
    [{ start: "24:00", end: "24:00" }, "24:00 start"],
    [{ start: "9:00", end: "10:00" }, "bad format"],
    [{ start: "09:00", end: "10:00", extra: 1 }, "extra key"],
  ])("rejects %j (%s)", (value, _label) => {
    expect(localIntervalSchema.safeParse(value).success).toBe(false);
  });
});

describe("weeklyHoursSchema", () => {
  it("accepts split days and missing days", () => {
    const r = weeklyHoursSchema.safeParse({
      "1": [
        { start: "09:00", end: "13:00" },
        { start: "15:00", end: "19:00" },
      ],
      "6": [{ start: "09:00", end: "12:00" }],
    });
    expect(r.success).toBe(true);
  });
  it("rejects overlapping intervals and unknown days", () => {
    expect(
      weeklyHoursSchema.safeParse({
        "1": [
          { start: "09:00", end: "13:00" },
          { start: "12:00", end: "14:00" },
        ],
      }).success,
    ).toBe(false);
    expect(weeklyHoursSchema.safeParse({ "8": [] }).success).toBe(false);
  });
});

describe("serviceInputSchema", () => {
  it("accepts a valid service", () => {
    expect(serviceInputSchema.safeParse(service).success).toBe(true);
  });
  it("rejects misaligned duration and buffer", () => {
    expect(serviceInputSchema.safeParse({ ...service, durationMin: 32 }).success).toBe(false);
    expect(serviceInputSchema.safeParse({ ...service, bufferMin: 7 }).success).toBe(false);
  });
  it("rejects a fixed deposit above the price", () => {
    const r = serviceInputSchema.safeParse({ ...service, deposit: { type: "fixed", amountMillimes: 70_000 } });
    expect(r.success).toBe(false);
  });
  it("rejects non-integer money", () => {
    expect(serviceInputSchema.safeParse({ ...service, priceMillimes: 12.5 }).success).toBe(false);
  });
});

describe("depositRuleSchema / localizedTextSchema", () => {
  it("validates deposit variants", () => {
    expect(depositRuleSchema.safeParse({ type: "percent", percent: 30 }).success).toBe(true);
    expect(depositRuleSchema.safeParse({ type: "percent", percent: 0 }).success).toBe(false);
    expect(depositRuleSchema.safeParse({ type: "fixed", amountMillimes: 0 }).success).toBe(false);
  });
  it("needs at least one language", () => {
    expect(localizedTextSchema.safeParse({}).success).toBe(false);
    expect(localizedTextSchema.safeParse({ ar: "تنظيف" }).success).toBe(true);
  });
});

describe("staffInputSchema", () => {
  it("accepts null hours (inherit opening hours)", () => {
    expect(staffInputSchema.safeParse({ name: "Amel", serviceIds: ["s1"], hours: null, active: true }).success).toBe(
      true,
    );
  });
});

describe("exceptionInputSchema", () => {
  const ramadan = {
    label: "Ramadan",
    from: "2027-02-08",
    to: "2027-03-09",
    closed: false,
    intervals: [{ start: "09:00", end: "15:00" }],
  };
  it("accepts special hours and closures", () => {
    expect(exceptionInputSchema.safeParse(ramadan).success).toBe(true);
    expect(
      exceptionInputSchema.safeParse({
        label: "Fête",
        from: "2027-03-20",
        to: "2027-03-20",
        closed: true,
        intervals: [],
      }).success,
    ).toBe(true);
  });
  it("rejects inconsistent ranges", () => {
    expect(exceptionInputSchema.safeParse({ ...ramadan, to: "2027-02-01" }).success).toBe(false);
    expect(exceptionInputSchema.safeParse({ ...ramadan, intervals: [] }).success).toBe(false);
    expect(exceptionInputSchema.safeParse({ ...ramadan, closed: true }).success).toBe(false);
    expect(exceptionInputSchema.safeParse({ ...ramadan, from: "2027-02-30" }).success).toBe(false);
  });
});

describe("reason categories", () => {
  it("exist for every business type and include 'other'", () => {
    for (const t of BUSINESS_TYPES) expect(REASON_CATEGORIES[t]).toContain("other");
  });
  it("are scoped per type", () => {
    expect(reasonCategorySchema("dentist").safeParse("cleaning").success).toBe(true);
    expect(reasonCategorySchema("salon").safeParse("cleaning").success).toBe(false);
  });
});

describe("commandSchema", () => {
  it("parses a booking command", () => {
    const r = commandSchema.safeParse({
      type: "appointment.create",
      businessId: "b1",
      serviceId: "s1",
      staffId: "st1",
      startAt: "2026-12-07T09:00:00.000Z",
      reasonCategory: "cleaning",
      client: { name: "Sami", phone: "+21620123456", preferredLanguage: "ar", consent: { whatsapp: true } },
    });
    expect(r.success).toBe(true);
  });
  it("rejects unknown command types, extra keys and bad ids", () => {
    expect(commandSchema.safeParse({ type: "db.write", businessId: "b1" }).success).toBe(false);
    expect(
      commandSchema.safeParse({ type: "exception.delete", businessId: "b1", exceptionId: "e1", x: 1 }).success,
    ).toBe(false);
    expect(commandSchema.safeParse({ type: "exception.delete", businessId: "../b", exceptionId: "e1" }).success).toBe(
      false,
    );
  });
  it("marks configuration commands owner-only", () => {
    expect(OWNER_ONLY_COMMANDS.has("service.upsert")).toBe(true);
    expect(OWNER_ONLY_COMMANDS.has("appointment.create")).toBe(false);
  });
});

describe("waitlistSignupSchema", () => {
  const signup = {
    whatsapp: "+21620123456",
    business_type: "dentist",
    business_name: "",
    email: "",
    consent: true,
    language: "fr",
    page: "",
    referrer: "",
  };
  it("matches the rules' constraints", () => {
    expect(waitlistSignupSchema.safeParse(signup).success).toBe(true);
    expect(waitlistSignupSchema.safeParse({ ...signup, consent: false }).success).toBe(false);
    expect(waitlistSignupSchema.safeParse({ ...signup, email: "nope" }).success).toBe(false);
    expect(waitlistSignupSchema.safeParse({ ...signup, created_by: "x" }).success).toBe(false);
  });
});

describe("businessSettingsSchema (reminders, deposit hold)", () => {
  const base = { slotStepMin: 15, minNoticeMin: 60, maxDaysAhead: 60 };
  it("accepts settings without the Phase 3 fields (older businesses) and fills defaults", () => {
    const parsed = businessSettingsSchema.parse(base);
    expect(effectiveSettings(parsed)).toEqual({
      ...base,
      reminderOffsetsMin: [1440, 120],
      depositHoldMin: 60,
      voice: { enabled: false, recordCalls: false },
    });
  });
  it("accepts chosen offsets and hold, including no reminders", () => {
    expect(businessSettingsSchema.safeParse({ ...base, reminderOffsetsMin: [], depositHoldMin: 30 }).success).toBe(
      true,
    );
    expect(DEFAULT_BUSINESS_SETTINGS.reminderOffsetsMin).toEqual([1440, 120]);
  });
  it("rejects unknown, duplicate or too many offsets and unknown holds", () => {
    expect(businessSettingsSchema.safeParse({ ...base, reminderOffsetsMin: [90] }).success).toBe(false);
    expect(businessSettingsSchema.safeParse({ ...base, reminderOffsetsMin: [120, 120] }).success).toBe(false);
    expect(businessSettingsSchema.safeParse({ ...base, reminderOffsetsMin: [60, 120, 180, 1440] }).success).toBe(false);
    expect(businessSettingsSchema.safeParse({ ...base, depositHoldMin: 45 }).success).toBe(false);
  });
});

describe("super admin account commands (ADR-0023)", () => {
  it("take one account and a yes or no", () => {
    expect(commandSchema.safeParse({ type: "operator.deleteAccount", uid: "u1" }).success).toBe(true);
    expect(commandSchema.safeParse({ type: "operator.deleteAccount" }).success).toBe(false);
    expect(commandSchema.safeParse({ type: "operator.setAccountDisabled", uid: "u1", disabled: true }).success).toBe(
      true,
    );
    expect(commandSchema.safeParse({ type: "operator.setAccountDisabled", uid: "u1" }).success).toBe(false);
    expect(commandSchema.safeParse({ type: "operator.setPlatformAdmin", uid: "u1", admin: false }).success).toBe(true);
    expect(commandSchema.safeParse({ type: "operator.setPlatformAdmin", uid: "u1", admin: "yes" }).success).toBe(false);
  });
  it("change a business's details with the owner's profile rules", () => {
    const profile = { name: "Salon Yasmine", type: "salon", defaultLanguage: "fr" };
    expect(commandSchema.safeParse({ type: "operator.updateBusiness", businessId: "b1", profile }).success).toBe(true);
    expect(commandSchema.safeParse({ type: "operator.updateBusiness", profile }).success).toBe(false);
    expect(
      commandSchema.safeParse({ type: "operator.updateBusiness", businessId: "b1", profile: { ...profile, name: "" } })
        .success,
    ).toBe(false);
    expect(
      commandSchema.safeParse({ type: "operator.updateBusiness", businessId: "b1", profile, ownerUid: "u1" }).success,
    ).toBe(false);
  });
  it("take a password of 8 to 128 characters, or just the account for a reset link", () => {
    const set = (password: string) => commandSchema.safeParse({ type: "operator.setPassword", uid: "u1", password });
    expect(set("12345678").success).toBe(true);
    expect(set("1234567").success).toBe(false);
    expect(set("x".repeat(129)).success).toBe(false);
    expect(commandSchema.safeParse({ type: "operator.sendPasswordReset", uid: "u1" }).success).toBe(true);
    expect(commandSchema.safeParse({ type: "operator.sendPasswordReset", uid: "u1", email: "a@b.c" }).success).toBe(
      false,
    );
  });
  it("are operator commands", () => {
    for (const type of [
      "operator.deleteAccount",
      "operator.setAccountDisabled",
      "operator.setPlatformAdmin",
      "operator.updateBusiness",
      "operator.setPassword",
      "operator.sendPasswordReset",
    ] as const) {
      expect(PLATFORM_ADMIN_COMMANDS.has(type)).toBe(true);
    }
  });
});

describe("support access commands (ADR-0022)", () => {
  it("accepts the lists and opening or leaving a business", () => {
    expect(commandSchema.safeParse({ type: "operator.listBusinesses" }).success).toBe(true);
    expect(commandSchema.safeParse({ type: "operator.listUsers" }).success).toBe(true);
    expect(commandSchema.safeParse({ type: "operator.listUsers", pageToken: "next" }).success).toBe(true);
    expect(commandSchema.safeParse({ type: "operator.listUsers", pageToken: "" }).success).toBe(false);
    expect(commandSchema.safeParse({ type: "support.open", businessId: "b1" }).success).toBe(true);
    expect(commandSchema.safeParse({ type: "support.open" }).success).toBe(false);
    expect(commandSchema.safeParse({ type: "support.close", businessId: "b1" }).success).toBe(true);
  });
  it("are operator commands", () => {
    for (const type of ["operator.listBusinesses", "operator.listUsers", "support.open", "support.close"] as const) {
      expect(PLATFORM_ADMIN_COMMANDS.has(type)).toBe(true);
    }
  });
  it("leave only a member's own notification preferences out (ADR-0023)", () => {
    expect([...SUPPORT_BLOCKED_COMMANDS]).toEqual(["member.setNotifications"]);
    // An operator command is never blocked or owner-only: it is checked on the operator list alone.
    for (const type of PLATFORM_ADMIN_COMMANDS) {
      expect(SUPPORT_BLOCKED_COMMANDS.has(type)).toBe(false);
      expect(OWNER_ONLY_COMMANDS.has(type)).toBe(false);
    }
  });
});
