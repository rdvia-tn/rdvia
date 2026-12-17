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
import { Avatar, IconButton, Logo, cx } from "./components/ui";
import { shownName } from "./profile/logic";

type Icon = (p: IconProps) => ReactNode;
interface MenuLink {
  to: string;
  key:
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
const MEMBER_LINKS = new Set<string>(["/agenda", "/inbox", "/profile", "/account"]);

/** Dashboard frame: the side menu (a drawer on small screens), the billing reminder and the page. */
export function Layout() {
  const { t } = useTranslation();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <div className="min-h-dvh lg:ps-64">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-50 focus:rounded-lg focus:bg-white focus:px-3 focus:py-2 focus:shadow-lift"
      >
        {t("app.skipToContent")}
      </a>

      {/* Wide screens: the menu stays on the side. */}
      <aside className="surface-ink fixed inset-y-0 start-0 z-30 hidden w-64 lg:block">
        <SideMenu />
      </aside>

      {/* Small screens: a top bar, and the same menu in a drawer. */}
      <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-ink-100 bg-white/85 px-3 py-2 backdrop-blur-md lg:hidden">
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
                tone="dark"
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

      <BillingBanner />
      <main id="main" className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
        {/* Keyed by path: each page fades in when it opens. */}
        <div key={location.pathname} className="motion-safe:animate-fade-up">
          <Outlet />
        </div>
      </main>
    </div>
  );
}

/** The menu itself: brand, business, pages, then the person signed in. */
function SideMenu({ onNavigate, closeButton }: { onNavigate?: () => void; closeButton?: ReactNode }) {
  const { t } = useTranslation();
  const { signOut, state } = useAuth();
  const { business, role } = useLoadedBusiness();
  const operator = state.status === "signedIn" && state.platformAdmin;
  const name = state.status === "signedIn" ? shownName(state.user) : "";
  const groups = GROUPS.map((group) => ({
    ...group,
    links: group.links.filter((l) => (l.to === "/operator" ? operator : role === "owner" || MEMBER_LINKS.has(l.to))),
  })).filter((group) => group.links.length > 0);

  return (
    <div className="texture-dots flex h-full flex-col text-ink-200">
      {/* A <header>: the language is changed here on every screen size. */}
      <header className="flex items-center gap-2 px-5 pt-5 pb-4">
        <Logo tone="dark" className="me-auto text-2xl" />
        <LanguageSwitcher tone="dark" />
        {closeButton}
      </header>
      <div className="mx-3 flex items-center gap-3 rounded-2xl bg-white/6 p-3 ring-1 ring-white/10">
        <Avatar name={business.name} size="sm" className="ring-white/20" />
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-white">{business.name}</p>
          <p className="truncate text-xs text-ink-300">{t(`business.types.${business.type}`)}</p>
        </div>
      </div>

      <nav aria-label={t("nav.main")} className="mt-4 flex-1 overflow-y-auto px-3 pb-4">
        {groups.map((group) => (
          <div key={group.key} className="mb-4">
            <p className="px-3 pb-1.5 text-[11px] font-semibold tracking-wider text-ink-400 uppercase">
              {t(group.key)}
            </p>
            <ul className="flex flex-col gap-0.5">
              {group.links.map((link) => (
                <li key={link.to}>
                  <NavLink
                    to={link.to}
                    onClick={onNavigate}
                    className={({ isActive }) =>
                      cx(
                        "group relative flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition duration-200",
                        "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-300",
                        isActive
                          ? "bg-white/10 text-white shadow-[inset_0_0_0_1px_rgb(255_255_255/0.08)]"
                          : "text-ink-200 hover:bg-white/6 hover:text-white",
                      )
                    }
                  >
                    {({ isActive }) => (
                      <>
                        <span
                          aria-hidden
                          className={cx(
                            "absolute inset-y-2 start-0 w-1 rounded-full bg-brand-300 transition-opacity duration-200",
                            isActive ? "opacity-100" : "opacity-0",
                          )}
                        />
                        <span
                          className={cx(
                            "transition-colors duration-200",
                            isActive ? "text-brand-300" : "text-ink-300 group-hover:text-brand-300",
                          )}
                        >
                          <link.icon className="size-[1.15rem]" />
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

      <div className="border-t border-white/10 p-3">
        {/* The person signed in: opens their profile. */}
        <NavLink
          to="/profile"
          aria-label={`${t("nav.profile")}: ${name}`}
          onClick={onNavigate}
          className={({ isActive }) =>
            cx(
              "group flex items-center gap-3 rounded-xl px-2 py-1.5 transition duration-200",
              "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-300",
              isActive ? "bg-white/10" : "hover:bg-white/6",
            )
          }
        >
          <Avatar name={name || "?"} size="sm" className="ring-white/20" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium text-white" dir="auto">
              {name}
            </span>
            <span className="block text-xs text-ink-300">{t(role === "owner" ? "team.owner" : "team.staffRole")}</span>
          </span>
          <ChevronRightIcon className="size-4 shrink-0 text-ink-400 transition group-hover:text-white rtl:-scale-x-100" />
        </NavLink>
        <button
          type="button"
          onClick={() => void signOut()}
          className={cx(
            "mt-1.5 flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium text-ink-200 transition",
            "hover:bg-white/8 hover:text-white",
            "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-300",
          )}
        >
          <SignOutIcon className="size-[1.15rem] text-ink-300 rtl:-scale-x-100" />
          {t("nav.signOut")}
        </button>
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
        "surface-ink m-0 h-dvh max-h-none w-72 max-w-[86vw] p-0 shadow-pop",
        "backdrop:bg-ink-950/55 backdrop:backdrop-blur-[2px]",
        "motion-safe:animate-drawer motion-safe:backdrop:animate-fade-in",
      )}
    >
      {children}
    </dialog>
  );
}
