import { formatLocale } from "@rdvia/i18n";
import { COLLECTIONS, type AppointmentRecord } from "@rdvia/shared";
import { collection, orderBy, query, Timestamp, where } from "firebase/firestore";
import { useEffect, useMemo, useState, type ComponentType, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { NewAppointmentDialog } from "../agenda/NewAppointmentDialog";
import { useAuth } from "../auth/AuthProvider";
import { localized, useLoadedBusiness } from "../business/BusinessProvider";
import { useNow } from "../billing/useNow";
import {
  CalendarIcon,
  ChatIcon,
  ChevronRightIcon,
  ClockIcon,
  PlusIcon,
  SparkIcon,
  type IconProps,
} from "../components/icons";
import {
  Alert,
  Avatar,
  Badge,
  Button,
  buttonClass,
  Card,
  CardHeader,
  cx,
  EmptyState,
  Skeleton,
} from "../components/ui";
import { currentLanguage } from "../i18n";
import { conversationTitle } from "../inbox/logic";
import { services as firebaseServices } from "../lib/firebase";
import { useLiveQuery } from "../lib/live";
import { formatLongDate, formatTime, instantRange, todayIn } from "../lib/time";
import { byAssistant, isolate, timeAgo, todaySummary } from "./activity";
import { HomeScene, periodAt } from "./HomeScene";
import { useNotifications } from "./notifications";

const STATUS_TONE = {
  confirmed: "brand",
  pending_deposit: "warning",
  completed: "neutral",
  no_show: "danger",
  cancelled: "neutral",
} as const;

/** Whether the person asked for less motion. jsdom has no `matchMedia`: no preference there. */
function reducedMotion(): boolean {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

/** Whether a count-up can run: a browser with animation frames, and no request for less motion. */
const canAnimate = (): boolean => typeof window.requestAnimationFrame === "function" && !reducedMotion();

/** A number that counts up to its value the first time it appears (shown as is with reduced motion). */
function useCountUp(value: number | undefined, ms = 700): number | undefined {
  const [frame, setFrame] = useState<{ shown: number; done: boolean }>({ shown: 0, done: false });
  const animate = value !== undefined && value > 0 && !frame.done && canAnimate();
  useEffect(() => {
    if (!animate) return;
    let id = 0;
    const start = performance.now();
    const step = (t: number) => {
      const p = Math.min(1, (t - start) / ms);
      // Ease out: fast first, then settles on the value.
      setFrame({ shown: Math.round(value * (1 - (1 - p) ** 3)), done: p >= 1 });
      if (p < 1) id = window.requestAnimationFrame(step);
    };
    id = window.requestAnimationFrame(step);
    return () => {
      window.cancelAnimationFrame(id);
    };
  }, [animate, value, ms]);
  return animate ? frame.shown : value;
}

/**
 * Home: today at a glance for every member. Today's appointments, the next one, clients waiting for a reply and what
 * the assistant booked in the last 24 hours, then today's schedule and the conversations to answer.
 */
export function HomePage() {
  const { t } = useTranslation();
  const { businessId, business, services, staff } = useLoadedBusiness();
  const { attention, bookings, failed } = useNotifications();
  const { db } = firebaseServices();
  const zone = business.timezone;
  const lang = currentLanguage();
  const locale = formatLocale(lang);
  const now = useNow();
  const today = todayIn(zone, now);
  const range = useMemo(() => instantRange([today], zone), [today, zone]);
  const [creating, setCreating] = useState(false);
  const { state } = useAuth();
  // The greeting follows the time of day where the business is; the first name only when the person gave one.
  const period = periodAt(now, zone);
  const night = period === "night";
  const greeting = t(`home.greeting.${period}`);
  const firstName = state.status === "signedIn" ? (state.user.displayName ?? "").trim().split(/\s+/)[0] : "";

  const todayQuery = useMemo(
    () =>
      query(
        collection(db, COLLECTIONS.businesses, businessId, COLLECTIONS.appointments),
        where("startAt", ">=", Timestamp.fromMillis(range.start)),
        where("startAt", "<", Timestamp.fromMillis(range.end)),
        orderBy("startAt"),
      ),
    [db, businessId, range.start, range.end],
  );
  const todayLive = useLiveQuery<AppointmentRecord<Timestamp>>(todayQuery);
  // A failed read shows an error and a dash, never "no appointments" or 0.
  const todayFailed = Boolean(todayLive.error);
  const summary = todayLive.data && !todayFailed ? todaySummary(todayLive.data, now) : undefined;
  const todays = summary?.todays;
  const upcoming = summary?.upcoming;
  const next = summary?.next;
  const booked = failed ? undefined : bookings?.filter((a) => byAssistant(a) && a.status !== "cancelled");
  const waiting = failed ? undefined : attention;

  const serviceName = (id: string) => {
    const s = services.find((x) => x.id === id);
    return s ? localized(s.name, lang) : "";
  };
  const staffName = (id: string) => staff.find((s) => s.id === id)?.name ?? "";
  const client = (name: string | null) => name ?? t("home.unknownClient");

  return (
    <div className="flex flex-col gap-6">
      <HomeScene period={period}>
        <p
          className={cx(
            "pe-14 text-sm font-medium sm:pe-0",
            night ? "text-white/85" : "text-ink-700",
            "dark:text-ink-700",
          )}
        >
          {t("home.intro", { date: formatLongDate(today, locale), business: business.name })}
        </p>
        <h1 className="mt-1 text-3xl leading-tight tracking-tight sm:text-4xl rtl:tracking-normal">
          {firstName ? t("home.greetingName", { greeting, name: isolate(firstName) }) : greeting}
        </h1>
        <div className="mt-5 flex flex-wrap items-center gap-2">
          <Link to="/inbox" className={buttonClass("secondary")}>
            <ChatIcon className="size-4" />
            {t("nav.inbox")}
          </Link>
          <Button
            onClick={() => {
              setCreating(true);
            }}
          >
            <PlusIcon className="size-4" />
            {t("agenda.newAppointment")}
          </Button>
        </div>
      </HomeScene>

      <section aria-labelledby="home-stats">
        <h2 id="home-stats" className="sr-only">
          {t("home.stats")}
        </h2>
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Stat
            index={0}
            to="/agenda"
            icon={CalendarIcon}
            tone="brand"
            label={t("home.todayCount")}
            value={todays?.length}
            text={todayFailed ? "–" : undefined}
            hint={upcoming ? t("home.todayLeft", { count: upcoming.length }) : undefined}
          />
          <Stat
            index={1}
            to="/agenda"
            icon={ClockIcon}
            tone="bloom"
            label={t("home.next")}
            text={
              todayFailed
                ? "–"
                : todays === undefined
                  ? undefined
                  : next
                    ? formatTime(next.startAt.toMillis(), zone, locale)
                    : "–"
            }
            hint={
              todays === undefined
                ? undefined
                : next
                  ? t("home.nextWith", {
                      client: isolate(client(next.clientName)),
                      service: serviceName(next.serviceId),
                    })
                  : t("home.nextNone")
            }
          />
          <Stat
            index={2}
            to="/inbox"
            icon={ChatIcon}
            tone="amber"
            label={t("home.attention")}
            value={waiting?.length}
            text={failed ? "–" : undefined}
            hint={waiting ? (waiting.length ? t("home.attentionHint") : t("home.attentionNone")) : undefined}
          />
          <Stat
            index={3}
            to="/agenda"
            icon={SparkIcon}
            tone="emerald"
            label={t("home.booked")}
            value={booked?.length}
            text={failed ? "–" : undefined}
            hint={t("home.bookedHint")}
          />
        </ul>
      </section>

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card className="min-w-0 motion-safe:animate-fade-up [animation-delay:200ms]">
          <CardHeader
            icon={<CalendarIcon />}
            title={t("home.schedule")}
            hint={t("home.scheduleHint")}
            actions={
              <Link to="/agenda" className={buttonClass("ghost", "sm")}>
                {t("home.openAgenda")}
                <ChevronRightIcon className="size-4 rtl:-scale-x-100" />
              </Link>
            }
          />
          {todayFailed ? (
            <Alert>{t("errors.generic")}</Alert>
          ) : todays === undefined ? (
            <Rows />
          ) : todays.length === 0 ? (
            <EmptyState compact icon={<CalendarIcon />} title={t("home.scheduleEmpty")}>
              {t("home.scheduleEmptyHint")}
            </EmptyState>
          ) : (
            <ol className="flex flex-col">
              {todays.map((a) => {
                const past = a.endAt.toMillis() <= now;
                const isNext = a.id === next?.id;
                return (
                  <li key={a.id} className="flex items-center gap-3 border-t border-ink-100 py-3 first:border-t-0">
                    <span
                      className={cx(
                        "w-14 shrink-0 font-mono text-sm tabular-nums",
                        // Over: the lightest text colour that still reads (4.5:1), not a faded row.
                        isNext ? "font-medium text-brand-700" : past ? "text-ink-400" : "text-ink-500",
                      )}
                    >
                      {formatTime(a.startAt.toMillis(), zone, locale)}
                    </span>
                    <span
                      aria-hidden
                      className={cx(
                        "h-8 w-[3px] shrink-0 rounded-full",
                        isNext ? "bg-bloom-600" : past ? "bg-ink-100" : "bg-ink-200",
                      )}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-ink-900">
                        <bdi>{client(a.clientName)}</bdi>
                      </span>
                      <span className="block truncate text-xs text-ink-500">
                        {serviceName(a.serviceId)}
                        {staffName(a.staffId) && ` · ${t("home.withStaff", { name: staffName(a.staffId) })}`}
                      </span>
                    </span>
                    {isNext && <span className="sr-only">{t("home.next")}</span>}
                    <Badge tone={STATUS_TONE[a.status]} dot>
                      {t(`status.${a.status}`)}
                    </Badge>
                  </li>
                );
              })}
            </ol>
          )}
        </Card>

        <Card className="min-w-0 motion-safe:animate-fade-up [animation-delay:280ms]">
          <CardHeader
            icon={<ChatIcon />}
            title={t("home.replies")}
            hint={t("home.repliesHint")}
            actions={
              <Link to="/inbox" className={buttonClass("ghost", "sm")}>
                {t("home.openInbox")}
                <ChevronRightIcon className="size-4 rtl:-scale-x-100" />
              </Link>
            }
          />
          {failed && !attention?.length ? (
            <Alert>{t("errors.generic")}</Alert>
          ) : attention === undefined ? (
            <Rows />
          ) : attention.length === 0 ? (
            <EmptyState compact icon={<ChatIcon />} title={t("home.repliesEmpty")}>
              {t("home.repliesEmptyHint")}
            </EmptyState>
          ) : (
            <ul className="-mx-2 flex flex-col gap-0.5">
              {attention.slice(0, 6).map((c) => {
                const name = conversationTitle(c) ?? t("home.unknownClient");
                return (
                  <li key={c.id}>
                    <Link
                      to={`/inbox/${c.id}`}
                      className={cx(
                        "group flex items-center gap-3 rounded-xl px-2 py-2.5 transition-colors duration-150",
                        "hover:bg-ink-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand",
                      )}
                    >
                      <Avatar name={name} size="sm" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-ink-900">
                          <bdi>{name}</bdi>
                        </span>
                        <span className="block text-xs text-ink-500">
                          {timeAgo(c.lastMessageAt.toMillis(), now, locale)}
                        </span>
                      </span>
                      <ChevronRightIcon className="size-4 shrink-0 text-ink-300 transition-transform duration-200 group-hover:text-ink-600 rtl:-scale-x-100 motion-safe:ltr:group-hover:translate-x-0.5 motion-safe:rtl:group-hover:-translate-x-0.5" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>

      {creating && (
        <NewAppointmentDialog
          defaultDate={today}
          defaultStaffId=""
          onClose={() => {
            setCreating(false);
          }}
        />
      )}
    </div>
  );
}

const TONES = {
  brand: "bg-brand-50 text-brand-700 ring-brand-100",
  bloom: "bg-bloom-50 text-bloom-600 ring-bloom-100",
  amber: "bg-amber-50 text-amber-800 ring-amber-200",
  emerald: "bg-emerald-50 text-emerald-800 ring-emerald-200",
} as const;

/** One figure of the day: the whole tile is a link to the page that shows the details. */
function Stat({
  index,
  to,
  icon: Icon,
  tone,
  label,
  value,
  text,
  hint,
}: {
  index: number;
  to: string;
  icon: ComponentType<IconProps>;
  tone: keyof typeof TONES;
  label: string;
  value?: number | undefined;
  text?: string | undefined;
  hint?: string | undefined;
}) {
  const shown = useCountUp(value);
  const loading = value === undefined && text === undefined;
  const style: CSSProperties = { animationDelay: `${String(index * 70)}ms` };
  return (
    <li className="motion-safe:animate-fade-up" style={style}>
      <Link
        to={to}
        className={cx(
          "group flex h-full flex-col gap-3 rounded-2xl border border-ink-200/80 bg-surface p-4 shadow-card",
          "transition-[border-color,box-shadow,transform] duration-200 ease-out-soft",
          "hover:border-brand-200 hover:shadow-lift motion-safe:hover:-translate-y-0.5",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand",
        )}
      >
        <span className="flex items-center justify-between gap-2">
          <span className="text-sm text-ink-500">{label}</span>
          <span
            aria-hidden
            className={cx(
              "grid size-9 place-items-center rounded-xl ring-1 transition-transform duration-300 ease-out-soft motion-safe:group-hover:scale-110",
              TONES[tone],
            )}
          >
            <Icon className="size-4.5" />
          </span>
        </span>
        {loading ? (
          <Skeleton className="h-9 w-16" />
        ) : (
          <span className="text-[2rem] leading-none font-medium tracking-tight text-ink-900 tabular-nums">
            {value !== undefined ? (
              <>
                <span aria-hidden>{shown}</span>
                <span className="sr-only">{value}</span>
              </>
            ) : (
              text
            )}
          </span>
        )}
        <span className="min-h-4 truncate text-xs text-ink-500">{hint}</span>
      </Link>
    </li>
  );
}

function Rows() {
  return (
    <div className="flex flex-col gap-3" aria-hidden>
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-10 w-full" />
      ))}
    </div>
  );
}
