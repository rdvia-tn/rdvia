import { formatLocale } from "@rdvia/i18n";
import { COLLECTIONS, type AppointmentRecord, type ConversationRecord } from "@rdvia/shared";
import { collection, limit, orderBy, query, Timestamp, where } from "firebase/firestore";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { localized, useLoadedBusiness } from "../business/BusinessProvider";
import { bannerFor, businessEntitlements, formatDate } from "../billing/logic";
import { useNow } from "../billing/useNow";
import { BellIcon, CalendarIcon, CardIcon, ChatIcon } from "../components/icons";
import { Alert, cx, IconButton, Spinner } from "../components/ui";
import { currentLanguage } from "../i18n";
import { services as firebaseServices } from "../lib/firebase";
import { useLiveQuery, type Doc } from "../lib/live";
import { formatTime } from "../lib/time";
import {
  activityItems,
  isolate,
  isUnread,
  readSeen,
  RECENT_MS,
  seenNow,
  timeAgo,
  writeSeen,
  type ActivityItem,
  type Seen,
} from "./activity";

const ATTENTION_SIZE = 20;
const BOOKINGS_SIZE = 20;
const HOUR_MS = 3_600_000;

export interface Notifications {
  /** `undefined` while the first answers load. */
  items: ActivityItem[] | undefined;
  attention: Doc<ConversationRecord<Timestamp>>[] | undefined;
  bookings: Doc<AppointmentRecord<Timestamp>>[] | undefined;
  /** A live source could not be read: say so rather than "nothing new". */
  failed: boolean;
  seen: Seen;
  unread: number;
  markRead: () => void;
}

const Context = createContext<Notifications | null>(null);
export const NotificationsContext = Context;

export function useNotifications(): Notifications {
  const value = useContext(Context);
  if (!value) throw new Error("useNotifications outside NotificationsProvider");
  return value;
}

/**
 * Live sources of the notifications, read once for the whole frame: clients waiting for a reply, bookings the
 * assistant made in the last 24 hours and, for owners, the billing reminder. Nothing new is stored: what was seen is
 * kept on this device only.
 */
export function NotificationsProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const { businessId, business, role } = useLoadedBusiness();
  const { db } = firebaseServices();
  const now = useNow();
  // The window moves once an hour, so the bookings listener is not restarted every minute.
  const since = Math.floor(now / HOUR_MS) * HOUR_MS - RECENT_MS;

  const attentionQuery = useMemo(
    () =>
      query(
        collection(db, COLLECTIONS.businesses, businessId, COLLECTIONS.conversations),
        where("needsAttention", "==", true),
        orderBy("lastMessageAt", "desc"),
        limit(ATTENTION_SIZE),
      ),
    [db, businessId],
  );
  const bookingsQuery = useMemo(
    () =>
      query(
        collection(db, COLLECTIONS.businesses, businessId, COLLECTIONS.appointments),
        where("createdAt", ">=", Timestamp.fromMillis(since)),
        orderBy("createdAt", "desc"),
        limit(BOOKINGS_SIZE),
      ),
    [db, businessId, since],
  );
  const attentionLive = useLiveQuery<ConversationRecord<Timestamp>>(attentionQuery);
  const bookingsLive = useLiveQuery<AppointmentRecord<Timestamp>>(bookingsQuery);
  const attention = attentionLive.data;
  const bookings = bookingsLive.data;
  const failed = Boolean(attentionLive.error ?? bookingsLive.error);

  const entitlements = role === "owner" ? businessEntitlements(business.subscription, now) : null;
  const banner = entitlements ? bannerFor(entitlements, now) : null;
  const items = useMemo(
    () => (attention && bookings ? activityItems(attention, bookings, banner, now) : undefined),
    // `banner` is a new object each render: its kind and date are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [attention, bookings, banner?.kind, banner && "date" in banner ? banner.date : null, now],
  );

  const [seen, setSeen] = useState<{ businessId: string; value: Seen }>(() => ({
    businessId,
    value: readSeen(businessId),
  }));
  const current = seen.businessId === businessId ? seen.value : readSeen(businessId);
  const unread = items ? items.filter((i) => isUnread(i, current)).length : 0;

  const markRead = useCallback(() => {
    if (!items) return;
    const value = seenNow(items, Date.now());
    writeSeen(businessId, value);
    setSeen({ businessId, value });
  }, [items, businessId]);

  // Say it when something new arrives while the page is open (not for what was already there on load).
  const [announcement, setAnnouncement] = useState("");
  const previous = useRef<number | null>(null);
  useEffect(() => {
    if (!items) return;
    if (previous.current !== null && unread > previous.current) {
      setAnnouncement(t("notifications.arrived", { count: unread }));
    }
    previous.current = unread;
  }, [items, unread, t]);

  const value = useMemo(
    () => ({ items, attention, bookings, failed, seen: current, unread, markRead }),
    [items, attention, bookings, failed, current, unread, markRead],
  );
  return (
    <Context.Provider value={value}>
      {children}
      {/* Rendered empty first, so screen readers announce the later text (WCAG 4.1.3). */}
      <p role="status" className="sr-only">
        {announcement}
      </p>
    </Context.Provider>
  );
}

/**
 * The bell: a button that opens the list of notifications below it (`icon`, in the top bar on phones) or beside it
 * (`row`, in the side menu). Escape or a click elsewhere closes it, and focus goes back to the button. Opening it
 * marks everything as read; what was new keeps its dot until it closes.
 */
export function NotificationBell({ variant }: { variant: "icon" | "row" }) {
  const { t } = useTranslation();
  const { items, failed, seen, unread, markRead } = useNotifications();
  const now = useNow();
  const [open, setOpen] = useState<{ seen: Seen } | null>(null);
  const wrapper = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const panelId = useId();
  const headingId = useId();

  const close = useCallback((returnFocus: boolean) => {
    setOpen(null);
    if (returnFocus) wrapper.current?.querySelector<HTMLButtonElement>("button[aria-controls]")?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    heading.current?.focus();
    const onPointer = (e: PointerEvent) => {
      if (!wrapper.current?.contains(e.target as Node)) close(false);
    };
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open, close]);

  const label = unread > 0 ? t("notifications.buttonNew", { count: unread }) : t("notifications.title");
  const toggle = () => {
    if (open) {
      close(false);
      return;
    }
    setOpen({ seen });
    markRead();
  };
  const count = unread > 9 ? "9+" : String(unread);

  return (
    <div
      ref={wrapper}
      className="relative"
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.stopPropagation();
          close(true);
        }
      }}
      onBlur={(e) => {
        // Tabbing out of the list closes it, like a menu.
        if (open && e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) close(false);
      }}
    >
      {variant === "icon" ? (
        <IconButton
          className="relative"
          aria-label={label}
          aria-expanded={Boolean(open)}
          aria-controls={panelId}
          onClick={toggle}
        >
          <BellIcon className={cx("size-5", unread > 0 && "motion-safe:animate-ring")} />
          {unread > 0 && <Dot count={count} />}
        </IconButton>
      ) : (
        <button
          type="button"
          aria-label={label}
          aria-expanded={Boolean(open)}
          aria-controls={panelId}
          onClick={toggle}
          className={cx(
            "group flex h-10 w-full items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors duration-200",
            "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand",
            open ? "bg-brand-50 text-brand-700" : "text-ink-500 hover:bg-ink-50 hover:text-ink-900",
          )}
        >
          <span className="relative text-ink-400 group-hover:text-ink-600">
            <BellIcon className={cx("size-[1.125rem]", unread > 0 && "motion-safe:animate-ring")} />
          </span>
          <span className="me-auto">{t("notifications.title")}</span>
          {unread > 0 && (
            <span
              aria-hidden
              className="min-w-5 rounded-full bg-bloom-600 px-1.5 py-0.5 text-center text-xs leading-none font-medium text-on-bloom tabular-nums motion-safe:animate-pop"
            >
              {count}
            </span>
          )}
        </button>
      )}

      <div
        id={panelId}
        role="dialog"
        aria-labelledby={headingId}
        hidden={!open}
        className={cx(
          "absolute z-40 w-[min(23rem,calc(100vw-1.5rem))] overflow-hidden rounded-2xl border border-ink-200/80 bg-surface shadow-pop",
          "motion-safe:animate-pop",
          variant === "icon" ? "end-0 top-full mt-2" : "start-full top-0 ms-3",
        )}
      >
        <div className="flex items-center justify-between border-b border-ink-100 px-4 py-3">
          <h2 ref={heading} id={headingId} tabIndex={-1} className="text-base text-ink-900 focus:outline-none">
            {t("notifications.title")}
          </h2>
        </div>
        {open && (
          <List
            items={items}
            failed={failed}
            seen={open.seen}
            now={now}
            onNavigate={() => {
              close(false);
            }}
          />
        )}
      </div>
    </div>
  );
}

function Dot({ count }: { count: string }) {
  return (
    <span
      aria-hidden
      className="absolute -end-0.5 -top-0.5 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-bloom-600 px-1 text-[0.6875rem] leading-none font-medium text-on-bloom ring-2 ring-surface tabular-nums motion-safe:animate-pop"
    >
      {count}
    </span>
  );
}

const ICONS = { attention: ChatIcon, booking: CalendarIcon, billing: CardIcon } as const;
const ICON_TONES = {
  attention: "bg-amber-50 text-amber-800 ring-amber-200",
  booking: "bg-brand-50 text-brand-700 ring-brand-100",
  billing: "bg-red-50 text-red-700 ring-red-200",
} as const;

function List({
  items,
  failed,
  seen,
  now,
  onNavigate,
}: {
  items: ActivityItem[] | undefined;
  failed: boolean;
  seen: Seen;
  now: number;
  onNavigate: () => void;
}) {
  const { t } = useTranslation();
  if (!items) {
    return (
      <div className="grid place-items-center py-8">
        <Spinner label={t("app.loading")} />
      </div>
    );
  }
  if (failed && items.length === 0) {
    return (
      <div className="p-3">
        <Alert>{t("errors.generic")}</Alert>
      </div>
    );
  }
  if (items.length === 0) {
    return (
      <div className="px-5 py-8 text-center">
        <p className="text-sm font-medium text-ink-900">{t("notifications.empty")}</p>
        <p className="mt-1 text-sm text-ink-500">{t("notifications.emptyHint")}</p>
      </div>
    );
  }
  return (
    <ul className="max-h-[min(28rem,70dvh)] overflow-y-auto p-1.5">
      {items.map((item, i) => (
        <li key={item.id} className="motion-safe:animate-fade-up" style={{ animationDelay: `${String(i * 30)}ms` }}>
          <Row item={item} isNew={isUnread(item, seen)} now={now} onNavigate={onNavigate} />
        </li>
      ))}
    </ul>
  );
}

function Row({
  item,
  isNew,
  now,
  onNavigate,
}: {
  item: ActivityItem;
  isNew: boolean;
  now: number;
  onNavigate: () => void;
}) {
  const { t } = useTranslation();
  const { business, services } = useLoadedBusiness();
  const lang = currentLanguage();
  const locale = formatLocale(lang);
  const Icon = ICONS[item.kind];
  const client = item.kind !== "billing" ? isolate(item.name ?? t("home.unknownClient")) : "";

  let title: string;
  let detail: string;
  switch (item.kind) {
    case "attention":
      title = t("notifications.attention", { name: client });
      detail = timeAgo(item.at, now, locale);
      break;
    case "booking": {
      const service = services.find((s) => s.id === item.serviceId);
      const when = `${formatDate(item.startAt, business.timezone, locale)} ${formatTime(item.startAt, business.timezone, locale)}`;
      title = t("notifications.booking", { name: client });
      detail = `${t("notifications.bookingDetail", { service: service ? localized(service.name, lang) : "", when })} · ${timeAgo(item.at, now, locale)}`;
      break;
    }
    case "billing": {
      const b = item.banner;
      const date = b.kind === "suspended" ? "" : formatDate(b.date, business.timezone, locale);
      title =
        b.kind === "suspended"
          ? t("billing.banner.suspended")
          : b.kind === "pastDue"
            ? t("billing.banner.pastDue", { date })
            : t("billing.banner.trialEnding", { date });
      detail = t("billing.banner.action");
      break;
    }
  }

  return (
    <Link
      to={item.href}
      onClick={onNavigate}
      className={cx(
        "flex items-start gap-3 rounded-xl px-3 py-2.5 transition-colors duration-150",
        "hover:bg-ink-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand",
        isNew && "bg-brand-50/60",
      )}
    >
      <span
        aria-hidden
        className={cx("grid size-9 shrink-0 place-items-center rounded-xl ring-1", ICON_TONES[item.kind])}
      >
        <Icon className="size-4.5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-ink-900">{title}</span>
        <span className="mt-0.5 block text-xs text-ink-500">{detail}</span>
      </span>
      {isNew && (
        <span className="mt-1.5 flex items-center">
          <span aria-hidden className="size-2 rounded-full bg-bloom-600" />
          <span className="sr-only">{t("notifications.new")}</span>
        </span>
      )}
    </Link>
  );
}
