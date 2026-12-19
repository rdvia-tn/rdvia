import { useTranslation } from "react-i18next";
import { useTheme } from "../lib/theme";
import { MoonIcon, SunIcon } from "./icons";
import { IconButton } from "./ui";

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
