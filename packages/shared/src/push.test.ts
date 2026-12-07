import { describe, expect, test } from "vitest";
import { commandSchema, OWNER_ONLY_COMMANDS } from "./commands.js";
import { HANDOFF_REASONS } from "./messaging.js";
import { effectivePrefs, pushText, pushTokenSchema, wantsPush } from "./push.js";
import { LANGUAGES } from "./constants.js";

const TOKEN = "ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]";

describe("push", () => {
  test("accepts Expo push tokens only", () => {
    expect(pushTokenSchema.safeParse(TOKEN).success).toBe(true);
    expect(pushTokenSchema.safeParse("ExpoPushToken[abc_DEF-123]").success).toBe(true);
    for (const bad of [
      "",
      "ExponentPushToken[]",
      "fcm:abc",
      "ExponentPushToken[a b]",
      `ExponentPushToken[${"a".repeat(161)}]`,
    ]) {
      expect(pushTokenSchema.safeParse(bad).success).toBe(false);
    }
  });

  test("preferences default to on and can be turned off per kind", () => {
    expect(effectivePrefs(undefined)).toEqual({ attention: true, bookings: true });
    expect(wantsPush(undefined, "booking")).toBe(true);
    expect(wantsPush({ attention: false }, "attention")).toBe(false);
    expect(wantsPush({ attention: false }, "booking")).toBe(true);
    expect(wantsPush({ bookings: false, attention: true }, "booking")).toBe(false);
  });

  test("texts exist in every language and never need client data", () => {
    for (const lang of LANGUAGES) {
      for (const reason of [...HANDOFF_REASONS, null]) {
        const t = pushText(lang, { kind: "attention", reason });
        expect(t.title.length).toBeGreaterThan(0);
        expect(t.body.length).toBeGreaterThan(0);
      }
    }
    expect(pushText("fr", { kind: "attention", reason: "missed_call" }).body).toBe(
      "Appel manqué : rappelez le client.",
    );
    expect(pushText("en", { kind: "attention", reason: "agent_unsure" }).body).toBe("Open the inbox to answer.");
    expect(pushText("fr", { kind: "booking", day: "mardi 8 déc.", time: "09:30", service: "Coupe" })).toEqual({
      title: "Nouveau rendez-vous pris par l'assistant",
      body: "Coupe, mardi 8 déc. à 09:30",
    });
  });

  test("device and preference commands", () => {
    expect(
      commandSchema.safeParse({ type: "device.register", token: TOKEN, platform: "android", language: "ar" }).success,
    ).toBe(true);
    expect(
      commandSchema.safeParse({ type: "device.register", token: TOKEN, platform: "web", language: "ar" }).success,
    ).toBe(false);
    expect(
      commandSchema.safeParse({ type: "device.register", token: TOKEN, platform: "ios", language: "fr", uid: "x" })
        .success,
    ).toBe(false);
    expect(commandSchema.safeParse({ type: "device.unregister", token: TOKEN }).success).toBe(true);
    expect(
      commandSchema.safeParse({
        type: "member.setNotifications",
        businessId: "biz1",
        notifications: { attention: true, bookings: false },
      }).success,
    ).toBe(true);
    expect(
      commandSchema.safeParse({
        type: "member.setNotifications",
        businessId: "biz1",
        notifications: { attention: true },
      }).success,
    ).toBe(false);
    expect(OWNER_ONLY_COMMANDS.has("member.setNotifications")).toBe(false);
  });
});
