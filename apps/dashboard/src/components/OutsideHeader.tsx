import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { useAuth } from "../auth/AuthProvider";
import { Button } from "./ui";
import { LanguageSwitcher } from "./LanguageSwitcher";

/**
 * Header of the pages shown outside the dashboard layout (no business set up yet, or an operator without one):
 * the brand, the links the page gives, the language and the way out.
 */
export function OutsideHeader({ links }: { links: readonly { to: string; label: string }[] }) {
  const { t } = useTranslation();
  const { signOut } = useAuth();
  return (
    <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <span className="text-xl font-bold text-brand">{t("app.name")}</span>
      <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {links.map((link) => (
          <Link key={link.to} to={link.to} className="text-sm font-medium text-slate-700 underline">
            {link.label}
          </Link>
        ))}
        <LanguageSwitcher />
        <Button variant="ghost" onClick={() => void signOut()}>
          {t("nav.signOut")}
        </Button>
      </span>
    </header>
  );
}
