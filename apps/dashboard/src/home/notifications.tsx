import { formatLocale } from "@rdvia/i18n";
import {
  COLLECTIONS,
  DEFAULT_TIMEZONE,
  NOTIFICATION_LIST_SIZE,
  type AppointmentRecord,
  type ClientRecord,
  type ConversationRecord,
  type MemberRecord,
  type NotificationRecord,
  type OperatorNotificationRecord,
} from "@rdvia/shared";
import { collection, documentId, limit, orderBy, query, Timestamp, where } from "firebase/firestore";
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
import { useAuth } from "../auth/AuthProvider";
import { localized, useBusiness } from "../business/BusinessProvider";
import { bannerFor, businessEntitlements, formatDate } from "../billing/logic";
import { useNow } from "../billing/useNow";
import {
  BellIcon,
  CalendarIcon,
  CardIcon,
  ChatIcon,
  ClockIcon,
  HeadsetIcon,
  ShieldIcon,
  SparkIcon,
  StaffIcon,
  StoreIcon,
  TagIcon,
  TeamIcon,
  UserIcon,
} from "../components/icons";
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
/** Firestore's `in` filter takes at most 30 values. */
const IN_LIMIT = 30;

export interface Notifications {
  /** `undefined` while the first answers load. */
  items: ActivityItem[] | undefined;
  attention: Doc<ConversationRecord<Timestamp>>[] | undefined;
  bookings: Doc<AppointmentRecord<Timestamp>>[] | undefined;
  /** Clients waiting or today's bookings could not be read (the home page says so rather than "nothing"). */
  failed: boolean;
  /** A source of the bell could not be read: what came is listed, with a warning. */
  incomplete: boolean;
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
 * Live sources of the notifications, read once for the whole frame (ADR-0024): clients waiting for a reply, what
 * changed in the business (bookings, the team and, for the owner, settings, billing and support access), for super
 * admins what happened on the platform, and for owners the billing reminder. What was seen is kept on this device.
 * Works outside a business too, for a super admin who has none.
 */
export function NotificationsProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const { state } = useAuth();
  const loaded = useBusiness();
  // Only a business that loaded: one that cannot be read (a super admin's lost access) has nothing to list.
  const business = loaded.business ?? null;
  const businessId = business ? loaded.businessId : null;
  const role = business ? loaded.role : null;
  const { db } = firebaseServices();
  const now = useNow();
  const uid = state.status === "signedIn" ? state.user.uid : null;
  const operator = state.status === "signedIn" && state.platformAdmin;
  const owner = role === "owner";
  // The window moves once an hour, so the bookings listener is not restarted every minute.
  const since = Math.floor(now / HOUR_MS) * HOUR_MS - RECENT_MS;

  const attentionQuery = useMemo(
    () =>
      businessId
        ? query(
            collection(db, COLLECTIONS.businesses, businessId, COLLECTIONS.conversations),
            where("needsAttention", "==", true),
            orderBy("lastMessageAt", "desc"),
            limit(ATTENTION_SIZE),
          )
        : null,
    [db, businessId],
  );
  const bookingsQuery = useMemo(
    () =>
      businessId
        ? query(
            collection(db, COLLECTIONS.businesses, businessId, COLLECTIONS.appointments),
            where("createdAt", ">=", Timestamp.fromMillis(since)),
            orderBy("createdAt", "desc"),
            limit(BOOKINGS_SIZE),
          )
        : null,
    [db, businessId, since],
  );
  // Staff may read the team's notifications only, and the rules check that the query asks for no more.
  const eventsQuery = useMemo(() => {
    if (!businessId || !role) return null;
    const feed = collection(db, COLLECTIONS.businesses, businessId, COLLECTIONS.notifications);
    return owner
      ? query(feed, orderBy("at", "desc"), limit(NOTIFICATION_LIST_SIZE))
      : query(feed, where("audience", "==", "team"), orderBy("at", "desc"), limit(NOTIFICATION_LIST_SIZE));
  }, [db, businessId, role, owner]);
  const platformQuery = useMemo(
    () =>
      operator
        ? query(collection(db, COLLECTIONS.operatorNotifications), orderBy("at", "desc"), limit(NOTIFICATION_LIST_SIZE))
        : null,
    [db, operator],
  );

  const attentionLive = useLiveQuery<ConversationRecord<Timestamp>>(attentionQuery);
  const bookingsLive = useLiveQuery<AppointmentRecord<Timestamp>>(bookingsQuery);
  const eventsLive = useLiveQuery<NotificationRecord<Timestamp>>(eventsQuery);
  const platformLive = useLiveQuery<OperatorNotificationRecord<Timestamp>>(platformQuery);
  const attention = attentionLive.data;
  const bookings = bookingsLive.data;
  const events = eventsLive.data;
  const platform = platformLive.data;
  const failed = Boolean(attentionLive.error ?? bookingsLive.error);
  const incomplete = Boolean(attentionLive.error ?? eventsLive.error ?? platformLive.error);

  const entitlements = owner && business ? businessEntitlements(business.subscription, now) : null;
  const banner = entitlements ? bannerFor(entitlements, now) : null;
  const items = useMemo(
    () =>
      attention && events && platform
        ? activityItems({ attention, events, platform }, banner, now, { uid, owner })
        : undefined,
    // `banner` is a new object each render: its kind and date are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [attention, events, platform, banner?.kind, banner && "date" in banner ? banner.date : null, now, uid, owner],
  );

  // Seen per business; a super admin outside any business has the platform's own.
  const scope = businessId ?? "platform";
  const [seen, setSeen] = useState<{ scope: string; value: Seen }>(() => ({ scope, value: readSeen(scope) }));
  const current = seen.scope === scope ? seen.value : readSeen(scope);
  const unread = items ? items.filter((i) => isUnread(i, current)).length : 0;

  const markRead = useCallback(() => {
    if (!items) return;
    const value = seenNow(items, Date.now());
    writeSeen(scope, value);
    setSeen({ scope, value });
  }, [items, scope]);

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
    () => ({ items, attention, bookings, failed, incomplete, seen: current, unread, markRead }),
    [items, attention, bookings, failed, incomplete, current, unread, markRead],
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
 * The bell: a button that opens the list of notifications below it (`icon`, in the top bar on phones and outside the
 * dashboard) or beside it (`row`, in the side menu). Escape or a click elsewhere closes it, and focus goes back to the
 * button. Opening it marks everything as read; what was new keeps its dot until it closes. `anchor: "parent"` opens
 * the list against the nearest positioned ancestor (the header outside the dashboard, made `relative`) instead of the
 * button: there the bell is not at the edge of the screen, and a list pinned to it would open off-screen on a phone.
 */
export function NotificationBell({
  variant,
  anchor = "button",
}: {
  variant: "icon" | "row";
  anchor?: "button" | "parent";
}) {
  const { t } = useTranslation();
  const { items, incomplete, seen, unread, markRead } = useNotifications();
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
      className={anchor === "button" ? "relative" : undefined}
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
          "absolute z-40 overflow-hidden rounded-2xl border border-ink-200/80 bg-surface shadow-pop",
          anchor === "button" ? "w-[min(23rem,calc(100vw-1.5rem))]" : "w-[min(23rem,100%)]",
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
            incomplete={incomplete}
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

function List({
  items,
  incomplete,
  seen,
  now,
  onNavigate,
}: {
  items: ActivityItem[] | undefined;
  incomplete: boolean;
  seen: Seen;
  now: number;
  onNavigate: () => void;
}) {
  const { t } = useTranslation();
  const names = useNames(items);
  if (!items) {
    return (
      <div className="grid place-items-center py-8">
        <Spinner label={t("app.loading")} />
      </div>
    );
  }
  if (incomplete && items.length === 0) {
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
    <div className="max-h-[min(28rem,70dvh)] overflow-y-auto">
      {incomplete && (
        <div className="px-3 pt-3">
          <Alert>{t("errors.generic")}</Alert>
        </div>
      )}
      <ul className="p-1.5">
        {items.map((item, i) => (
          <li
            key={item.id}
            className="motion-safe:animate-fade-up"
            style={{ animationDelay: `${String(Math.min(i, 12) * 30)}ms` }}
          >
            <Row item={item} isNew={isUnread(item, seen)} now={now} names={names} onNavigate={onNavigate} />
          </li>
        ))}
      </ul>
    </div>
  );
}

interface Names {
  client: (id: string | undefined) => string | null;
  member: (uid: string) => string | null;
}

/**
 * Client and team names for the list, read from the records while it is open: notifications hold ids only, so a
 * deleted client or account leaves no name behind (ADR-0024).
 */
function useNames(items: ActivityItem[] | undefined): Names {
  const { businessId } = useBusiness();
  const { db } = firebaseServices();
  const events = (items ?? []).filter((i) => i.kind === "event");
  const clientIds = [...new Set(events.flatMap((i) => (i.details.clientId ? [i.details.clientId] : [])))].slice(
    0,
    IN_LIMIT,
  );
  const clientKey = clientIds.join(",");
  const hasEvents = events.length > 0;
  const clientsQuery = useMemo(
    () =>
      businessId && clientKey
        ? query(
            collection(db, COLLECTIONS.businesses, businessId, COLLECTIONS.clients),
            where(documentId(), "in", clientKey.split(",")),
          )
        : null,
    [db, businessId, clientKey],
  );
  const membersQuery = useMemo(
    () =>
      businessId && hasEvents ? query(collection(db, COLLECTIONS.businesses, businessId, COLLECTIONS.members)) : null,
    [db, businessId, hasEvents],
  );
  const clients = useLiveQuery<ClientRecord<Timestamp>>(clientsQuery).data;
  const members = useLiveQuery<MemberRecord<Timestamp>>(membersQuery).data;
  return useMemo(
    () => ({
      client: (id) => (id ? (clients?.find((c) => c.id === id)?.name ?? null) : null),
      member: (uid) => members?.find((m) => m.id === uid)?.email ?? null,
    }),
    [clients, members],
  );
}

/** Icons of the list, looked up by name so each row renders a known component. */
const ICONS = {
  calendar: CalendarIcon,
  card: CardIcon,
  chat: ChatIcon,
  clock: ClockIcon,
  headset: HeadsetIcon,
  shield: ShieldIcon,
  spark: SparkIcon,
  staff: StaffIcon,
  store: StoreIcon,
  tag: TagIcon,
  team: TeamIcon,
  user: UserIcon,
} as const;
type IconName = keyof typeof ICONS;
const TONES = {
  attention: "bg-amber-50 text-amber-800 ring-amber-200",
  brand: "bg-brand-50 text-brand-700 ring-brand-100",
  billing: "bg-red-50 text-red-700 ring-red-200",
  neutral: "bg-ink-50 text-ink-600 ring-ink-200",
} as const;

/** Icon and colour of a change in the business: bookings in the brand colour, what went wrong in amber. */
function eventLook(action: string): { icon: IconName; tone: keyof typeof TONES } {
  if (action.startsWith("appointment.")) {
    const bad = ["appointment.cancelled", "appointment.no_show", "appointment.hold_expired"].includes(action);
    return { icon: "calendar", tone: bad ? "attention" : "brand" };
  }
  if (action.startsWith("member.") || action.startsWith("invitation.") || action === "business.transferOwnership") {
    return { icon: "team", tone: "brand" };
  }
  if (action.startsWith("service.")) return { icon: "tag", tone: "neutral" };
  if (action.startsWith("staff.")) return { icon: "staff", tone: "neutral" };
  if (action.startsWith("exception.") || action === "business.setOpeningHours") {
    return { icon: "clock", tone: "neutral" };
  }
  if (action.startsWith("client.")) return { icon: "user", tone: "neutral" };
  if (action.startsWith("payment.") || action.startsWith("invoice.") || action.startsWith("billing.")) {
    return { icon: "card", tone: "neutral" };
  }
  if (action.startsWith("support.")) return { icon: "headset", tone: "attention" };
  return { icon: "store", tone: "neutral" };
}

function platformIcon(action: string): IconName {
  if (action.startsWith("platformAdmin.")) return "shield";
  if (action.startsWith("business.")) return "store";
  if (action.startsWith("member.")) return "team";
  if (action.startsWith("invoice.")) return "card";
  if (action.startsWith("waitlist.")) return "spark";
  return "user";
}

function Row({
  item,
  isNew,
  now,
  names,
  onNavigate,
}: {
  item: ActivityItem;
  isNew: boolean;
  now: number;
  names: Names;
  onNavigate: () => void;
}) {
  const { t } = useTranslation();
  const { business, services, staff } = useBusiness();
  const lang = currentLanguage();
  const locale = formatLocale(lang);
  const timezone = business?.timezone ?? DEFAULT_TIMEZONE;
  const ago = timeAgo(item.at, now, locale);

  /** Who did it, when it is worth saying. */
  const by = (): string | null => {
    if (item.kind !== "event" && item.kind !== "platform") return null;
    if (item.mine) return t("notifications.byYou");
    const actor = item.actor;
    switch (actor.type) {
      case "member": {
        const email = names.member(actor.uid);
        return email ? t("notifications.byMember", { name: isolate(email) }) : t("notifications.byTeamMember");
      }
      case "operator":
        return t(item.kind === "platform" ? "notifications.bySuperAdmin" : "notifications.bySupport");
      case "ai":
        return t("notifications.byAssistant");
      case "system":
        return t("notifications.bySystem");
      default:
        // The account itself (a request, a new business) or a visitor of the landing page.
        return null;
    }
  };
  const when = (startAt: number) => `${formatDate(startAt, timezone, locale)} ${formatTime(startAt, timezone, locale)}`;
  const line = (...parts: (string | null)[]) => parts.filter(Boolean).join(" · ");

  let icon: IconName;
  let tone: keyof typeof TONES;
  let title: string;
  let detail: string;
  switch (item.kind) {
    case "attention":
      icon = "chat";
      tone = "attention";
      title = t("notifications.attention", { name: isolate(item.name ?? t("home.unknownClient")) });
      detail = ago;
      break;
    case "event": {
      ({ icon, tone } = eventLook(item.action));
      const { details, target } = item;
      const member = () => isolate(names.member(target.id) ?? t("notifications.someone"));
      let name = "";
      if (item.action.startsWith("appointment.")) {
        name = isolate(names.client(details.clientId) ?? t("home.unknownClient"));
      } else if (item.action.startsWith("member.") || item.action === "business.transferOwnership") {
        name = member();
      } else if (item.action.startsWith("service.")) {
        const service = services?.find((s) => s.id === target.id);
        name = isolate(service ? localized(service.name, lang) : "");
      } else if (item.action.startsWith("staff.")) {
        name = isolate(staff?.find((s) => s.id === target.id)?.name ?? "");
      }
      title = t(`notifications.events.${item.action}`, { name, number: details.invoiceNumber ?? "" });
      const service = details.serviceId ? services?.find((s) => s.id === details.serviceId) : undefined;
      const booking =
        details.startAt === undefined
          ? null
          : service
            ? t("notifications.bookingDetail", { service: localized(service.name, lang), when: when(details.startAt) })
            : when(details.startAt);
      detail = line(booking, by(), ago);
      break;
    }
    case "platform": {
      icon = platformIcon(item.action);
      tone = "brand";
      const type = item.businessType
        ? t(`business.types.${item.businessType}`)
        : t("notifications.platform.unknownType");
      title = t(`notifications.platform.${item.action}`, { name: isolate(item.business?.name ?? ""), type });
      detail = line(t("shell.superAdmin"), by(), ago);
      break;
    }
    case "billing": {
      icon = "card";
      tone = "billing";
      const b = item.banner;
      const date = b.kind === "suspended" ? "" : formatDate(b.date, timezone, locale);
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

  const Icon = ICONS[icon];
  const className = cx(
    "flex items-start gap-3 rounded-xl px-3 py-2.5 transition-colors duration-150",
    isNew && "bg-brand-50/60",
  );
  const content = (
    <>
      <span aria-hidden className={cx("grid size-9 shrink-0 place-items-center rounded-xl ring-1", TONES[tone])}>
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
    </>
  );
  if (!item.href) return <div className={className}>{content}</div>;
  return (
    <Link
      to={item.href}
      onClick={onNavigate}
      className={cx(
        className,
        "hover:bg-ink-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand",
      )}
    >
      {content}
    </Link>
  );
}
