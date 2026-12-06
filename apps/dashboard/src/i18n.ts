import { DASHBOARD_NS, isLanguage, pickLanguage, resources, textDirection } from "@rdvia/i18n";
import type { Language } from "@rdvia/shared";
import i18next from "i18next";
import { initReactI18next } from "react-i18next";

const STORAGE_KEY = "rdvia.lang";

/** Saved choice → browser languages → French. */
export function initialLanguage(): Language {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(STORAGE_KEY);
  } catch {
    // storage blocked: fall through to the browser languages
  }
  return isLanguage(saved) ? saved : pickLanguage(navigator.languages);
}

/** Keep <html lang dir> in step with the UI language (Arabic switches the whole layout to right-to-left). */
export function applyDocumentLanguage(language: Language): void {
  document.documentElement.lang = language;
  document.documentElement.dir = textDirection(language);
}

export async function setLanguage(language: Language): Promise<void> {
  try {
    localStorage.setItem(STORAGE_KEY, language);
  } catch {
    // not persisted; the choice still applies to this tab
  }
  await i18next.changeLanguage(language);
}

export function currentLanguage(): Language {
  return isLanguage(i18next.language) ? i18next.language : "fr";
}

export async function initI18n(language: Language = initialLanguage()): Promise<typeof i18next> {
  i18next.on("languageChanged", (lng) => {
    if (isLanguage(lng)) applyDocumentLanguage(lng);
  });
  await i18next.use(initReactI18next).init({
    resources,
    lng: language,
    fallbackLng: "en",
    defaultNS: DASHBOARD_NS,
    ns: [DASHBOARD_NS],
    interpolation: { escapeValue: false }, // React escapes
    returnNull: false,
  });
  applyDocumentLanguage(language);
  return i18next;
}
