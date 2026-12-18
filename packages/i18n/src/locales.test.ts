import {
  APPOINTMENT_STATUSES,
  BUSINESS_TYPES,
  CHANNELS,
  DOMAIN_ERROR_CODES,
  LANGUAGES,
  REASON_CATEGORIES,
  WEEKDAYS,
} from "@rdvia/shared";
import { describe, expect, it } from "vitest";
import { ar, en, formatLocale, fr, isLanguage, pickLanguage, resources, textDirection } from "./index.js";

interface Tree {
  readonly [key: string]: string | Tree;
}

/** Flatten nested messages to `a.b.c` → string. */
function flatten(tree: Tree, prefix = ""): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") out.set(path, value);
    else for (const [k, v] of flatten(value, path)) out.set(k, v);
  }
  return out;
}

const tags = (s: string): string[] => [...s.matchAll(/<\/?(\w+)\s*\/?>/g)].map((m) => m[1] ?? "").sort();
const placeholders = (s: string): string[] => [...s.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1] ?? "").sort();

const reference = flatten(en);
const locales = { fr: flatten(fr), ar: flatten(ar) };

describe.each(Object.entries(locales))("%s", (_name, messages) => {
  it("has exactly the English keys", () => {
    expect([...messages.keys()].sort()).toEqual([...reference.keys()].sort());
  });

  it("uses the same placeholders as English", () => {
    for (const [key, text] of reference) {
      expect(placeholders(messages.get(key) ?? ""), key).toEqual(placeholders(text));
    }
  });

  it("uses the same markup tags as English, so a translation cannot lose the <bdi> that isolates a name or a phone", () => {
    for (const [key, text] of reference) {
      expect(tags(messages.get(key) ?? ""), key).toEqual(tags(text));
    }
  });

  it("has no empty strings", () => {
    for (const [key, text] of messages) expect(text.trim(), key).not.toBe("");
  });
});

describe("domain coverage", () => {
  const has = (path: string): boolean => reference.has(path);

  it("labels every business type, status, channel, weekday and language", () => {
    for (const type of BUSINESS_TYPES) expect(has(`business.types.${type}`), type).toBe(true);
    for (const status of APPOINTMENT_STATUSES) expect(has(`status.${status}`), status).toBe(true);
    for (const channel of CHANNELS) expect(has(`channels.${channel}`), channel).toBe(true);
    for (const day of WEEKDAYS) expect(has(`hours.weekdays.${String(day)}`)).toBe(true);
    for (const lang of LANGUAGES) expect(has(`languages.${lang}`), lang).toBe(true);
  });

  it("labels every reason category of every vertical", () => {
    for (const reasons of Object.values(REASON_CATEGORIES)) {
      for (const reason of reasons) expect(has(`reasons.${reason}`), reason).toBe(true);
    }
  });

  it("explains every domain error code", () => {
    for (const code of DOMAIN_ERROR_CODES) expect(has(`errors.domain.${code}`), code).toBe(true);
  });
});

describe("helpers", () => {
  it("builds i18next resources for every language", () => {
    expect(Object.keys(resources).sort()).toEqual([...LANGUAGES].sort());
    expect(resources.ar.dashboard).toBe(ar);
  });

  it("knows Arabic is right-to-left", () => {
    expect(textDirection("ar")).toBe("rtl");
    expect(textDirection("fr")).toBe("ltr");
    expect(textDirection("en")).toBe("ltr");
  });

  it("validates language codes", () => {
    expect(isLanguage("ar")).toBe(true);
    expect(isLanguage("de")).toBe(false);
    expect(isLanguage(null)).toBe(false);
  });

  it("picks the first supported browser language, else French", () => {
    expect(pickLanguage(["de-DE", "ar-TN", "fr"])).toBe("ar");
    expect(pickLanguage(["EN-us"])).toBe("en");
    expect(pickLanguage(["de", "it"])).toBe("fr");
    expect(pickLanguage([])).toBe("fr");
  });

  it("formats with Western digits in Arabic", () => {
    const n = new Intl.NumberFormat(formatLocale("ar")).format(1234);
    expect(n).toMatch(/1.?234/);
  });
});
