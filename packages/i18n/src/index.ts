// @rdvia/i18n: dashboard translations (en, fr, ar). Framework-free: the dashboard loads them into i18next.
import { LANGUAGES, type Language } from "@rdvia/shared";
import { ar } from "./locales/ar.js";
import { en } from "./locales/en.js";
import { fr } from "./locales/fr.js";

export { ar, en, fr };
export type DashboardMessages = typeof en;

/** i18next namespace for the dashboard strings. */
export const DASHBOARD_NS = "dashboard";

/** i18next `resources` object: language → namespace → messages. */
export const resources = {
  en: { [DASHBOARD_NS]: en },
  fr: { [DASHBOARD_NS]: fr },
  ar: { [DASHBOARD_NS]: ar },
} as const satisfies Record<Language, Record<typeof DASHBOARD_NS, unknown>>;

/** Language used when nothing else matches (most Rdvia businesses work in French). */
export const DEFAULT_LANGUAGE: Language = "fr";

export function isLanguage(value: unknown): value is Language {
  return typeof value === "string" && (LANGUAGES as readonly string[]).includes(value);
}

export function textDirection(language: Language): "ltr" | "rtl" {
  return language === "ar" ? "rtl" : "ltr";
}

/** BCP 47 locale for dates, times and numbers. Tunisian Arabic and French formats, Western digits. */
export function formatLocale(language: Language): string {
  return { en: "en-GB", fr: "fr-TN", ar: "ar-TN" }[language];
}

/** First supported language in a list of browser preferences (`navigator.languages`), else the default. */
export function pickLanguage(preferences: readonly string[]): Language {
  for (const pref of preferences) {
    const base = pref.toLowerCase().split("-")[0];
    if (isLanguage(base)) return base;
  }
  return DEFAULT_LANGUAGE;
}

export type { Messages } from "./types.js";
