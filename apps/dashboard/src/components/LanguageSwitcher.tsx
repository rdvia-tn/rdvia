import { LANGUAGES } from "@rdvia/shared";
import { isLanguage } from "@rdvia/i18n";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { setLanguage } from "../i18n";
import { GlobeIcon } from "./icons";
import { cx } from "./ui";

/** Language of the interface. `tone="dark"` is for dark surfaces (the side menu). */
export function LanguageSwitcher({ tone = "light" }: { tone?: "light" | "dark" }) {
  const { t, i18n } = useTranslation();
  const id = useId();
  return (
    <div className="relative flex items-center">
      <label htmlFor={id} className="sr-only">
        {t("nav.language")}
      </label>
      <span
        aria-hidden
        className={cx(
          "pointer-events-none absolute start-2.5 grid place-items-center",
          tone === "dark" ? "text-ink-300" : "text-ink-400",
        )}
      >
        <GlobeIcon className="size-4" />
      </span>
      <select
        id={id}
        value={i18n.language}
        onChange={(e) => {
          if (isLanguage(e.target.value)) void setLanguage(e.target.value);
        }}
        className={cx(
          "cursor-pointer rounded-lg border py-1.5 ps-8 pe-2 text-sm font-medium transition-colors",
          "focus-visible:outline-2 focus-visible:outline-offset-1",
          tone === "dark"
            ? "border-white/10 bg-white/6 text-ink-100 hover:bg-white/10 focus-visible:outline-brand-300"
            : "border-ink-200 bg-surface text-ink-700 hover:border-ink-300 focus-visible:outline-brand",
        )}
      >
        {LANGUAGES.map((lang) => (
          // The list itself is drawn by the system: dark text on its own light background.
          <option key={lang} value={lang} lang={lang} className="bg-surface text-ink-900">
            {t(`languages.${lang}`)}
          </option>
        ))}
      </select>
    </div>
  );
}
