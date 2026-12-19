import type { ReactNode } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { useAuth } from "../auth/AuthProvider";
import { SignOutIcon } from "./icons";
import { Button, Logo } from "./ui";
import { LanguageSwitcher } from "./LanguageSwitcher";
import { ThemeToggle } from "./ThemeToggle";

/**
 * Header of the pages shown outside the dashboard layout (no business set up yet, or an operator without one):
 * the brand, the links the page gives, the language, `extra` controls (the super admin's bell) and the way out.
 * Positioned, so a popup in `extra` can open against the whole header (`NotificationBell anchor="parent"`).
 */
export function OutsideHeader({
  links,
  extra,
}: {
  links: readonly { to: string; label: string }[];
  extra?: ReactNode;
}) {
  const { t } = useTranslation();
  const { signOut } = useAuth();
  return (
    <header className="relative flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <Logo className="text-2xl" />
      <span className="flex flex-wrap items-center gap-x-2 gap-y-2">
        {links.map((link) => (
          <Link
            key={link.to}
            to={link.to}
            className="rounded-lg px-2.5 py-1.5 text-sm font-medium text-ink-600 transition hover:bg-ink-100 hover:text-ink-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
          >
            {link.label}
          </Link>
        ))}
        <LanguageSwitcher />
        <ThemeToggle />
        {extra}
        <Button
          variant="ghost"
          icon={<SignOutIcon className="size-4 rtl:-scale-x-100" />}
          onClick={() => void signOut()}
        >
          {t("nav.signOut")}
        </Button>
      </span>
    </header>
  );
}
