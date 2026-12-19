import { useTranslation } from "react-i18next";
import { useTheme } from "../lib/theme";
import { MoonIcon, SunIcon } from "./icons";
import { IconButton, Switch } from "./ui";

/** Switches between the light and the dark theme: a toggle button, pressed when dark mode is on. */
export function ThemeToggle() {
  const { t } = useTranslation();
  const [theme, setTheme] = useTheme();
  const dark = theme === "dark";
  return (
    <IconButton
      aria-label={t("shell.darkMode")}
      aria-pressed={dark}
      onClick={() => {
        setTheme(dark ? "light" : "dark");
      }}
    >
      {/* The icon turns in when the theme changes. */}
      <span key={theme} className="motion-safe:animate-pop">
        {dark ? <SunIcon className="size-[1.125rem]" /> : <MoonIcon className="size-[1.125rem]" />}
      </span>
    </IconButton>
  );
}

/** The same choice as a labelled switch, for the side menu: easy to find, and its state is visible. */
export function ThemeSwitch() {
  const { t } = useTranslation();
  const [theme, setTheme] = useTheme();
  return (
    <Switch
      checked={theme === "dark"}
      onChange={(event) => {
        setTheme(event.currentTarget.checked ? "dark" : "light");
      }}
      // The text and its icon first, the switch at the end of the row (mirrored in Arabic).
      className="h-9 w-full flex-row-reverse justify-between rounded-lg px-3 font-medium text-ink-500 transition-colors hover:bg-ink-50 hover:text-ink-900"
      label={
        <span className="flex items-center gap-3">
          <MoonIcon className="size-[1.125rem] text-ink-400" />
          {t("shell.darkMode")}
        </span>
      }
    />
  );
}
