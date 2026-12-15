import { NavLink, Outlet, useLocation } from "react-router";
import { useTranslation } from "react-i18next";
import { useAuth } from "./auth/AuthProvider";
import { BillingBanner } from "./billing/BillingBanner";
import { useLoadedBusiness } from "./business/BusinessProvider";
import { LanguageSwitcher } from "./components/LanguageSwitcher";
import { Button, cx } from "./components/ui";

const LINKS = [
  { to: "/agenda", key: "nav.agenda" },
  { to: "/inbox", key: "nav.inbox" },
  { to: "/services", key: "nav.services" },
  { to: "/staff", key: "nav.staff" },
  { to: "/hours", key: "nav.hours" },
  { to: "/reminders", key: "nav.reminders" },
  { to: "/calls", key: "nav.calls" },
  { to: "/team", key: "nav.team" },
  { to: "/billing", key: "nav.billing" },
  { to: "/account", key: "nav.account" },
] as const;

/** Pages every member sees; the others are owner-only. */
const MEMBER_LINKS = new Set<string>(["/agenda", "/inbox", "/account"]);

/** Rdvia operators only (ADR-0015), whatever their role in this business. */
const OPERATOR_LINK = { to: "/operator", key: "nav.operator" } as const;

export function Layout() {
  const { t } = useTranslation();
  const { signOut, state } = useAuth();
  const { business, role } = useLoadedBusiness();
  const location = useLocation();
  const operator = state.status === "signedIn" && state.platformAdmin;
  const links = [
    ...LINKS.filter((l) => role === "owner" || MEMBER_LINKS.has(l.to)),
    ...(operator ? [OPERATOR_LINK] : []),
  ];
  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-10 focus:rounded focus:bg-white focus:px-3 focus:py-2"
      >
        {t("app.skipToContent")}
      </a>
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <div className="flex items-baseline gap-2">
            <span className="text-lg font-bold text-brand">{t("app.name")}</span>
            <span className="text-sm text-slate-600">{business.name}</span>
          </div>
          <nav aria-label={t("nav.main")} className="order-last w-full sm:order-none sm:w-auto">
            <ul className="flex gap-1 overflow-x-auto">
              {links.map((link) => (
                <li key={link.to}>
                  <NavLink
                    to={link.to}
                    className={({ isActive }) =>
                      cx(
                        "block rounded-lg px-3 py-1.5 text-sm font-medium whitespace-nowrap",
                        isActive ? "bg-brand-soft text-brand-dark" : "text-slate-700 hover:bg-slate-100",
                      )
                    }
                  >
                    {t(link.key)}
                  </NavLink>
                </li>
              ))}
            </ul>
          </nav>
          <div className="ms-auto flex items-center gap-2">
            <LanguageSwitcher />
            <Button variant="ghost" onClick={() => void signOut()}>
              {t("nav.signOut")}
            </Button>
          </div>
        </div>
      </header>
      <BillingBanner />
      <main id="main" className="mx-auto w-full max-w-7xl flex-1 px-4 py-6">
        {/* Keyed by path: each page fades in when it opens. */}
        <div key={location.pathname} className="motion-safe:animate-fade-up">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
