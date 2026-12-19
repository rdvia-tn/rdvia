import { useEffect, useRef, useState, type ReactNode } from "react";
import { NavLink, Outlet, useLocation } from "react-router";
import { useTranslation } from "react-i18next";
import { useAuth } from "./auth/AuthProvider";
import { BillingBanner } from "./billing/BillingBanner";
import { useLoadedBusiness } from "./business/BusinessProvider";
import {
  BellIcon,
  CalendarIcon,
  CardIcon,
  ChatIcon,
  ChevronRightIcon,
  ClockIcon,
  CloseIcon,
  HomeIcon,
  LockIcon,
  MenuIcon,
  PhoneIcon,
  ShieldIcon,
  SignOutIcon,
  StaffIcon,
  TagIcon,
  TeamIcon,
  UserIcon,
  type IconProps,
} from "./components/icons";
import { LanguageSwitcher } from "./components/LanguageSwitcher";
import { ThemeToggle } from "./components/ThemeToggle";
import { Avatar, IconButton, Logo, cx } from "./components/ui";
import { NotificationBell, NotificationsProvider } from "./home/notifications";
import { SupportBanner } from "./operator/SupportBanner";
import { shownName } from "./profile/logic";

type Icon = (p: IconProps) => ReactNode;
interface MenuLink {
  to: string;
  key:
    | "nav.home"
    | "nav.agenda"
    | "nav.inbox"
    | "nav.services"
    | "nav.staff"
    | "nav.hours"
    | "nav.reminders"
    | "nav.calls"
    | "nav.team"
    | "nav.billing"
    | "nav.account"
    | "nav.profile"
    | "nav.operator";
  icon: Icon;
}

/** The menu, grouped by what the pages are for. Groups with no visible page are left out. */
const GROUPS: readonly { key: "shell.daily" | "shell.setup" | "shell.business" | "shell.rdvia"; links: MenuLink[] }[] =
  [
    {
      key: "shell.daily",
      links: [
        { to: "/home", key: "nav.home", icon: HomeIcon },
        { to: "/agenda", key: "nav.agenda", icon: CalendarIcon },
        { to: "/inbox", key: "nav.inbox", icon: ChatIcon },
      ],
    },
    {
      key: "shell.setup",
      links: [
        { to: "/services", key: "nav.services", icon: TagIcon },
        { to: "/staff", key: "nav.staff", icon: StaffIcon },
        { to: "/hours", key: "nav.hours", icon: ClockIcon },
        { to: "/reminders", key: "nav.reminders", icon: BellIcon },
        { to: "/calls", key: "nav.calls", icon: PhoneIcon },
      ],
    },
    {
      key: "shell.business",
      links: [
        { to: "/team", key: "nav.team", icon: TeamIcon },
        { to: "/billing", key: "nav.billing", icon: CardIcon },
        { to: "/profile", key: "nav.profile", icon: UserIcon },
        { to: "/account", key: "nav.account", icon: LockIcon },
      ],
    },
    // Rdvia operators only (ADR-0015), whatever their role in this business.
    { key: "shell.rdvia", links: [{ to: "/operator", key: "nav.operator", icon: ShieldIcon }] },
  ];

/** Pages every member sees; the others are owner-only. */
const MEMBER_LINKS = new Set<string>(["/home", "/agenda", "/inbox", "/profile", "/account"]);

/** Dashboard frame: the side menu (a drawer on small screens), the billing reminder and the page. */
export function Layout() {
  const { t } = useTranslation();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <NotificationsProvider>
      <div className="min-h-dvh lg:ps-64">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-50 focus:rounded-lg focus:bg-surface focus:px-3 focus:py-2 focus:shadow-lift"
        >
          {t("app.skipToContent")}
        </a>

        {/* Wide screens: the menu stays on the side. */}
        <aside className="fixed inset-y-0 start-0 z-30 hidden w-64 border-e border-ink-200/70 bg-surface lg:block">
          <SideMenu />
        </aside>

        {/* Small screens: a top bar, and the same menu in a drawer. */}
        <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-ink-200/70 bg-surface/85 px-3 py-2 backdrop-blur-md lg:hidden">
          <IconButton
            aria-label={t("shell.openMenu")}
            aria-expanded={menuOpen}
            onClick={() => {
              setMenuOpen(true);
            }}
          >
            <MenuIcon />
          </IconButton>
          <Logo />
          <div className="ms-auto">
            <NotificationBell variant="icon" />
          </div>
        </header>
        {menuOpen && (
          <Drawer
            label={t("nav.main")}
            onClose={() => {
              setMenuOpen(false);
            }}
          >
            <SideMenu
              onNavigate={() => {
                setMenuOpen(false);
              }}
              closeButton={
                <IconButton
                  data-autofocus
                  aria-label={t("shell.closeMenu")}
                  onClick={() => {
                    setMenuOpen(false);
                  }}
                >
                  <CloseIcon />
                </IconButton>
              }
            />
          </Drawer>
        )}

        <SupportBanner />
        <BillingBanner />
        <main id="main" className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          {/* Keyed by path: each page fades in when it opens. */}
          <div key={location.pathname} className="motion-safe:animate-fade-up">
            <Outlet />
          </div>
        </main>
      </div>
    </NotificationsProvider>
  );
}

/** The menu itself: brand, business, pages, then the person signed in. */
function SideMenu({ onNavigate, closeButton }: { onNavigate?: () => void; closeButton?: ReactNode }) {
  const { t } = useTranslation();
  const { signOut, state } = useAuth();
  const { business, role, support } = useLoadedBusiness();
  const operator = state.status === "signedIn" && state.platformAdmin;
  const name = state.status === "signedIn" ? shownName(state.user) : "";
  const groups = GROUPS.map((group) => ({
    ...group,
    links: group.links.filter((l) => (l.to === "/operator" ? operator : role === "owner" || MEMBER_LINKS.has(l.to))),
  })).filter((group) => group.links.length > 0);

  return (
    <div className="flex h-full flex-col text-ink-700">
      {/* A <header>: the language is changed here on every screen size. */}
      <header className="flex items-center gap-2 px-5 pt-5 pb-4">
        <Logo className="me-auto" />
        <LanguageSwitcher />
        {closeButton}
      </header>
      <div className="mx-3 flex items-center gap-3 rounded-2xl border border-brand-100 bg-linear-to-b from-brand-50 to-surface p-2.5">
        <Avatar name={business.name} size="sm" />
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-ink-900">{business.name}</p>
          <p className="truncate text-xs text-ink-400">{t(`business.types.${business.type}`)}</p>
        </div>
      </div>

      {/* Phones have the bell in the top bar; the drawer is a modal, so the list could not open beside it. */}
      {!closeButton && (
        <div className="mx-3 mt-3">
          <NotificationBell variant="row" />
        </div>
      )}

      <nav aria-label={t("nav.main")} className="mt-4 flex-1 overflow-y-auto px-3 pb-4">
        {groups.map((group) => (
          <div key={group.key} className="mt-6 first:mt-0">
            <p className="px-3 pb-2 text-xs font-medium text-ink-400">{t(group.key)}</p>
            <ul className="flex flex-col gap-0.5">
              {group.links.map((link) => (
                <li key={link.to}>
                  <NavLink
                    to={link.to}
                    onClick={onNavigate}
                    className={({ isActive }) =>
                      cx(
                        "group relative flex h-10 items-center gap-3 rounded-xl px-3 text-sm font-medium",
                        "transition-colors duration-200",
                        "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand",
                        // A bar on the start edge grows in for the page that is open.
                        "before:absolute before:inset-y-2 before:start-0 before:w-[3px] before:rounded-full before:bg-brand",
                        "before:transition-transform before:duration-300 before:ease-out-soft",
                        isActive
                          ? "bg-brand-50 text-brand-700 before:scale-y-100"
                          : "text-ink-500 before:scale-y-0 hover:bg-ink-50 hover:text-ink-900",
                      )
                    }
                  >
                    {({ isActive }) => (
                      <>
                        <span
                          className={cx(
                            "transition-[color,transform] duration-200 ease-out-soft",
                            isActive
                              ? "text-brand"
                              : "text-ink-400 group-hover:text-ink-600 motion-safe:group-hover:scale-110",
                          )}
                        >
                          <link.icon className="size-[1.125rem]" />
                        </span>
                        {t(link.key)}
                      </>
                    )}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>

      <div className="border-t border-ink-200/80 p-3">
        {/* The person signed in: opens their profile. */}
        <NavLink
          to="/profile"
          aria-label={`${t("nav.profile")}: ${name}`}
          onClick={onNavigate}
          className={({ isActive }) =>
            cx(
              "group flex items-center gap-3 rounded-lg px-2 py-1.5 transition-colors duration-150",
              "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand",
              isActive ? "bg-brand-50" : "hover:bg-ink-50",
            )
          }
        >
          <Avatar name={name || "?"} size="sm" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium text-ink-900" dir="auto">
              {name}
            </span>
            <span className="block text-xs text-ink-400">
              {t(support ? "support.role" : role === "owner" ? "team.owner" : "team.staffRole")}
              {/* The role in this business, then the platform one: "Staff · Super admin" (ADR-0023). */}
              {operator && !support && ` · ${t("shell.superAdmin")}`}
            </span>
          </span>
          <ChevronRightIcon className="size-4 shrink-0 text-ink-300 transition-[color,transform] duration-200 group-hover:text-ink-600 rtl:-scale-x-100 motion-safe:ltr:group-hover:translate-x-0.5 motion-safe:rtl:group-hover:-translate-x-0.5" />
        </NavLink>
        {/* Sign out, and the light/dark switch beside it (the header holds the language, on every screen size). */}
        <div className="mt-1 flex items-center gap-1">
          <button
            type="button"
            onClick={() => void signOut()}
            className={cx(
              "flex h-9 flex-1 items-center gap-3 rounded-lg px-3 text-sm font-medium text-ink-500 transition-colors",
              "hover:bg-ink-50 hover:text-ink-900",
              "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand",
            )}
          >
            <SignOutIcon className="size-[1.125rem] text-ink-400 rtl:-scale-x-100" />
            {t("nav.signOut")}
          </button>
          <ThemeToggle />
        </div>
      </div>
    </div>
  );
}

/**
 * The menu on small screens: a native modal <dialog> (focus stays inside, Escape closes) that slides in from the
 * start edge. A click on the dimmed page behind it closes it.
 */
function Drawer({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || dialog.open) return;
    dialog.showModal();
    // Start on the close button, not on the first control of the menu (the language list).
    dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={label}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className={cx(
        "m-0 h-dvh max-h-none w-72 max-w-[86vw] bg-surface p-0 shadow-pop",
        "backdrop:bg-ink-950/50",
        "motion-safe:animate-drawer motion-safe:backdrop:animate-fade-in",
      )}
    >
      {children}
    </dialog>
  );
}
