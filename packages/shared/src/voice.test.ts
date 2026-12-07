import { describe, expect, test } from "vitest";
import { commandSchema, OWNER_ONLY_COMMANDS } from "./commands.js";
import { businessSettingsSchema, DEFAULT_BUSINESS_SETTINGS } from "./schemas.js";
import { finalCallStatus, recordingPath, VOICE_LANGUAGES, voiceGreeting } from "./voice.js";

describe("voice", () => {
  test("greeting names the business and adds the recording notice only when recorded", () => {
    expect(voiceGreeting("fr", "Salon Nour", false)).toBe(
      "Bonjour, vous êtes en ligne avec l'assistant automatique de Salon Nour. Comment puis-je vous aider ?",
    );
    expect(voiceGreeting("fr", "Salon Nour", true)).toContain("Cet appel est enregistré");
    expect(voiceGreeting("ar", "صالون نور", true)).toContain("مسجلة");
  });

  test("Tunisian Arabic for recognition, Arabic voice for synthesis", () => {
    expect(VOICE_LANGUAGES.ar.stt).toBe("ar-TN");
    expect(VOICE_LANGUAGES.ar.voice.startsWith(VOICE_LANGUAGES.ar.tts)).toBe(true);
    expect(VOICE_LANGUAGES.fr.voice.startsWith("fr-FR")).toBe(true);
  });

  test("recording path is under the business", () => {
    expect(recordingPath("biz1", "c".repeat(64))).toBe(`recordings/biz1/${"c".repeat(64)}.wav`);
  });

  test("final status after Meta's terminate", () => {
    expect(finalCallStatus("answered")).toBe("completed");
    expect(finalCallStatus("completed")).toBe("completed");
    expect(finalCallStatus("ringing")).toBe("missed");
    expect(finalCallStatus("rejected")).toBe("rejected");
  });

  test("voice settings: optional, strict, off by default", () => {
    const base = { slotStepMin: 15, minNoticeMin: 60, maxDaysAhead: 60 };
    expect(businessSettingsSchema.safeParse(base).success).toBe(true);
    expect(businessSettingsSchema.safeParse({ ...base, voice: { enabled: true, recordCalls: false } }).success).toBe(
      true,
    );
    expect(businessSettingsSchema.safeParse({ ...base, voice: { enabled: true } }).success).toBe(false);
    expect(
      businessSettingsSchema.safeParse({ ...base, voice: { enabled: true, recordCalls: true, extra: 1 } }).success,
    ).toBe(false);
    expect(DEFAULT_BUSINESS_SETTINGS.voice).toEqual({ enabled: false, recordCalls: false });
  });

  test("recording URL command is owner-only and takes a document id", () => {
    expect(OWNER_ONLY_COMMANDS.has("call.recordingUrl")).toBe(true);
    expect(
      commandSchema.safeParse({ type: "call.recordingUrl", businessId: "b1", callId: "a".repeat(64) }).success,
    ).toBe(true);
    expect(commandSchema.safeParse({ type: "call.recordingUrl", businessId: "b1", callId: "wacid.x/y" }).success).toBe(
      false,
    );
  });
});
