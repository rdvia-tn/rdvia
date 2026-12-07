import AsyncStorage from "@react-native-async-storage/async-storage";
import { DASHBOARD_NS, isLanguage, pickLanguage, resources } from "@rdvia/i18n";
import type { Language } from "@rdvia/shared";
import { getLocales } from "expo-localization";
import i18next from "i18next";
import { initReactI18next } from "react-i18next";

const STORAGE_KEY = "rdvia.lang";

/** Saved choice → phone languages → French. */
export async function initialLanguage(): Promise<Language> {
  const saved = await AsyncStorage.getItem(STORAGE_KEY).catch(() => null);
  if (isLanguage(saved)) return saved;
  return pickLanguage(getLocales().map((l) => l.languageTag));
}

export async function setLanguage(language: Language): Promise<void> {
  await AsyncStorage.setItem(STORAGE_KEY, language).catch(() => undefined);
  await i18next.changeLanguage(language);
}

export function currentLanguage(): Language {
  return isLanguage(i18next.language) ? i18next.language : "fr";
}

/** Same strings as the dashboard (@rdvia/i18n), plus the `mobile` section. */
export async function initI18n(language: Language): Promise<typeof i18next> {
  if (i18next.isInitialized) {
    await i18next.changeLanguage(language);
    return i18next;
  }
  await i18next.use(initReactI18next).init({
    resources,
    lng: language,
    fallbackLng: "en",
    defaultNS: DASHBOARD_NS,
    ns: [DASHBOARD_NS],
    interpolation: { escapeValue: false }, // React Native renders text, no HTML
    returnNull: false,
  });
  return i18next;
}
