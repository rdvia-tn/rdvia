import { formatLocale } from "@rdvia/i18n";
import { businessIntervals, staffIntervals, type ScheduleContext } from "@rdvia/scheduling";
import { COLLECTIONS, type AppointmentRecord, type ExceptionRecord } from "@rdvia/shared";
import { collection, doc, orderBy, query, Timestamp, where } from "firebase/firestore";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { localized, useLoadedBusiness, type Staff } from "../business/BusinessProvider";
import { CalendarIcon, ChevronLeftIcon, ChevronRightIcon, PlusIcon, StaffIcon } from "../components/icons";
import {
  Alert,
  Avatar,
  Button,
  buttonClass,
  Card,
  cx,
  EmptyState,
  IconButton,
  inputClass,
  PageHeader,
  Segmented,
} from "../components/ui";
import { currentLanguage } from "../i18n";
import { services as firebaseServices } from "../lib/firebase";
import { layoutLanes } from "../lib/layout";
import { useLiveQuery, type Doc } from "../lib/live";
import {
  addDays,
  formatDay,
  formatLongDate,
  formatTime,
  gridBounds,
  instantRange,
  localParts,
  todayIn,
  viewDates,
  type AgendaView,
} from "../lib/time";
import { AppointmentDialog } from "./AppointmentDialog";
import { NewAppointmentDialog } from "./NewAppointmentDialog";

export type Appointment = Doc<AppointmentRecord<Timestamp>>;

/** Height of one minute in the grid, in pixels (1 hour = 84 px). */
const PX_PER_MIN = 1.4;

interface Column {
  key: string;
  label: string;
  date: string;
  staff: Staff | null;
}

const STATUS_STYLE: Record<Appointment["status"], string> = {
  confirmed: "border-brand bg-brand-50 text-brand-900 hover:bg-brand-100",
  pending_deposit: "border-amber-500 bg-amber-50 text-amber-900 hover:bg-amber-100",
  completed: "border-ink-300 bg-ink-100 text-ink-600 hover:bg-ink-200/70",
  no_show: "border-red-400 bg-red-50 text-red-800 hover:bg-red-100",
  cancelled: "border-ink-200 bg-white text-ink-400 line-through",
};

/** Statuses explained under the grid, with the colour of their blocks. */
const LEGEND: [Exclude<Appointment["status"], "cancelled">, string][] = [
  ["confirmed", "bg-brand"],
  ["pending_deposit", "bg-amber-500"],
  ["completed", "bg-ink-300"],
  ["no_show", "bg-red-400"],
];

/** The current time, refreshed every minute (for the "now" line of the grid). */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => {
      setNow(Date.now());
    }, 60_000);
    return () => {
      window.clearInterval(id);
    };
  }, []);
  return now;
}

const hhmm = (minutes: number): string =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

export function AgendaPage() {
  const { t } = useTranslation();
  const { businessId, business, services, staff, role } = useLoadedBusiness();
  const { db } = firebaseServices();
  const zone = business.timezone;
  const now = localParts(useNow(), zone);
  const lang = currentLanguage();
  const locale = formatLocale(lang);

  const [view, setView] = useState<AgendaView>("day");
  const [anchor, setAnchor] = useState(() => todayIn(zone));
  const [staffFilter, setStaffFilter] = useState("all");
  const [creating, setCreating] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const dates = useMemo(() => viewDates(view, anchor), [view, anchor]);
  const range = useMemo(() => instantRange(dates, zone), [dates, zone]);

  const appointmentsQuery = useMemo(
    () =>
      query(
        collection(doc(db, COLLECTIONS.businesses, businessId), COLLECTIONS.appointments),
        where("startAt", ">=", Timestamp.fromMillis(range.start)),
        where("startAt", "<", Timestamp.fromMillis(range.end)),
        orderBy("startAt"),
      ),
    [db, businessId, range.start, range.end],
  );
  const exceptionsQuery = useMemo(
    () => collection(doc(db, COLLECTIONS.businesses, businessId), COLLECTIONS.exceptions),
    [db, businessId],
  );
  const appointments = useLiveQuery<AppointmentRecord<Timestamp>>(appointmentsQuery);
  const exceptions = useLiveQuery<ExceptionRecord<Timestamp>>(exceptionsQuery);

  const activeStaff = staff.filter((s) => s.active);
  const shownStaff = staffFilter === "all" ? activeStaff : activeStaff.filter((s) => s.id === staffFilter);
  const visible = (appointments.data ?? []).filter(
    (a) => a.status !== "cancelled" && (staffFilter === "all" || a.staffId === staffFilter),
  );

  const ctx: ScheduleContext = {
    timezone: zone,
    openingHours: business.openingHours,
    exceptions: exceptions.data ?? [],
    staff: activeStaff,
    busy: [],
  };

  const columns: Column[] =
    view === "day"
      ? shownStaff.map((s) => ({ key: s.id, label: s.name, date: anchor, staff: s }))
      : dates.map((d) => ({
          key: d,
          label: formatDay(d, locale),
          date: d,
          staff: staffFilter === "all" ? null : (shownStaff[0] ?? null),
        }));

  const toLocalSpan = (i: { start: number; end: number }) => {
    const start = localParts(i.start, zone);
    const end = localParts(i.end, zone);
    return { date: start.date, start: start.minutes, end: end.date === start.date ? end.minutes : 24 * 60 };
  };

  const columnData = columns.map((col) => {
    const open = (col.staff ? staffIntervals(ctx, col.staff, col.date) : businessIntervals(ctx, col.date)).map(
      toLocalSpan,
    );
    const blocks = visible
      .filter((a) =>
        view === "day" ? a.staffId === col.key : localParts(a.startAt.toMillis(), zone).date === col.date,
      )
      .map((a) => ({ appointment: a, ...toLocalSpan({ start: a.startAt.toMillis(), end: a.endAt.toMillis() }) }));
    return { col, open, blocks };
  });

  const bounds = gridBounds(
    business.openingHours,
    dates,
    columnData.flatMap((c) => [...c.open, ...c.blocks]),
  );
  const height = (bounds.end - bounds.start) * PX_PER_MIN;
  const hours = Array.from({ length: (bounds.end - bounds.start) / 60 + 1 }, (_, i) => bounds.start + i * 60);
  const y = (minutes: number) => `${String((minutes - bounds.start) * PX_PER_MIN)}px`;

  const step = view === "day" ? 1 : 7;
  const heading =
    view === "day"
      ? formatLongDate(anchor, locale)
      : `${formatDay(dates[0] ?? anchor, locale)} – ${formatDay(dates[dates.length - 1] ?? anchor, locale)}`;

  const selected = selectedId ? (appointments.data ?? []).find((a) => a.id === selectedId) : undefined;
  const serviceName = (id: string) => {
    const service = services.find((s) => s.id === id);
    return service ? localized(service.name, lang) : "";
  };

  const today = todayIn(zone);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        icon={<CalendarIcon className="size-5" />}
        title={t("agenda.title")}
        description={<span aria-live="polite">{heading}</span>}
        actions={
          <Button
            variant="primary"
            icon={<PlusIcon className="size-4" />}
            onClick={() => {
              setCreating(true);
            }}
          >
            {t("agenda.newAppointment")}
          </Button>
        }
      />

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-ink-100 bg-white p-2 shadow-card">
        <Segmented
          label={t("agenda.view")}
          value={view}
          onChange={setView}
          options={[
            { value: "day", label: t("agenda.day") },
            { value: "week", label: t("agenda.week") },
          ]}
        />
        <div className="flex items-center gap-1">
          <IconButton
            aria-label={t("agenda.previous")}
            onClick={() => {
              setAnchor(addDays(anchor, -step));
            }}
          >
            <ChevronLeftIcon className="size-5 rtl:-scale-x-100" />
          </IconButton>
          <Button
            size="sm"
            onClick={() => {
              setAnchor(today);
            }}
          >
            {t("agenda.today")}
          </Button>
          <IconButton
            aria-label={t("agenda.next")}
            onClick={() => {
              setAnchor(addDays(anchor, step));
            }}
          >
            <ChevronRightIcon className="size-5 rtl:-scale-x-100" />
          </IconButton>
        </div>
        <label className="ms-auto flex items-center gap-2 text-sm font-medium text-ink-500">
          <StaffIcon className="size-4.5" />
          <span className="sr-only">{t("agenda.staffFilter")}</span>
          <select
            className={cx(inputClass(), "w-auto py-1.5")}
            value={staffFilter}
            onChange={(e) => {
              setStaffFilter(e.target.value);
            }}
          >
            <option value="all">{t("agenda.allStaff")}</option>
            {activeStaff.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      {appointments.error && <Alert>{t("errors.generic")}</Alert>}
      {activeStaff.length === 0 ? (
        <Card>
          <EmptyState
            icon={<StaffIcon className="size-6" />}
            title={t("agenda.noStaffTitle")}
            action={
              role === "owner" && (
                <Link to="/staff" className={buttonClass("primary")}>
                  {t("staff.add")}
                </Link>
              )
            }
          >
            {t("agenda.noStaff")}
          </EmptyState>
        </Card>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-ink-100 bg-white shadow-card">
          <div className="overflow-x-auto">
            <div
              className="grid min-w-max"
              style={{ gridTemplateColumns: `3.75rem repeat(${String(columns.length)}, minmax(9.5rem, 1fr))` }}
            >
              <div className="border-b border-ink-100 bg-ink-50/60" />
              {columns.map((col) => {
                const isToday = col.date === today;
                return (
                  <div
                    key={col.key}
                    className={cx(
                      "flex items-center justify-center gap-2 border-b border-s border-ink-100 bg-ink-50/60 px-2 py-2.5",
                      "text-sm font-semibold text-ink-700",
                    )}
                  >
                    {view === "day" ? (
                      <>
                        <Avatar name={col.label} size="sm" />
                        <span className="truncate">{col.label}</span>
                      </>
                    ) : (
                      <span className={cx(isToday && "rounded-full bg-brand px-2.5 py-0.5 text-white shadow-brand")}>
                        {col.label}
                      </span>
                    )}
                  </div>
                );
              })}

              <div className="relative" style={{ blockSize: `${String(height)}px` }} aria-hidden>
                {hours.map((m) => (
                  <span
                    key={m}
                    className="absolute end-2 -translate-y-1/2 text-[11px] font-medium text-ink-400 tabular-nums"
                    style={{ insetBlockStart: y(m) }}
                    dir="ltr"
                  >
                    {m < bounds.end ? hhmm(m) : ""}
                  </span>
                ))}
              </div>

              {columnData.map(({ col, open, blocks }) => {
                const lanes = layoutLanes(blocks.map((b) => ({ id: b.appointment.id, start: b.start, end: b.end })));
                const showNow = col.date === today && now.minutes > bounds.start && now.minutes < bounds.end;
                return (
                  <div
                    key={col.key}
                    className="hatch relative border-s border-ink-100"
                    style={{ blockSize: `${String(height)}px` }}
                  >
                    {open.length === 0 && (
                      <span className="absolute inset-x-0 top-3 text-center text-xs font-medium text-ink-400">
                        {t("agenda.closedDay")}
                      </span>
                    )}
                    {open.map((o) => (
                      <div
                        key={`${String(o.start)}-${String(o.end)}`}
                        className="absolute inset-x-0 bg-white"
                        style={{
                          insetBlockStart: y(o.start),
                          blockSize: `${String((o.end - o.start) * PX_PER_MIN)}px`,
                        }}
                      />
                    ))}
                    {hours.map((m) => (
                      <div
                        key={m}
                        className="absolute inset-x-0 border-t border-ink-100"
                        style={{ insetBlockStart: y(m) }}
                      />
                    ))}
                    {showNow && (
                      <div
                        aria-hidden
                        className="pointer-events-none absolute inset-x-0 z-10 flex -translate-y-1/2 items-center"
                        style={{ insetBlockStart: y(now.minutes) }}
                      >
                        <span className="relative -ms-1 grid size-2 place-items-center">
                          <span className="absolute size-2 rounded-full bg-rose-500 motion-safe:animate-ring" />
                          <span className="size-2 rounded-full bg-rose-500" />
                        </span>
                        <span className="h-px flex-1 bg-rose-500/70" />
                      </div>
                    )}
                    {blocks.map(({ appointment: a, start, end }) => {
                      const place = lanes.get(a.id) ?? { lane: 0, lanes: 1 };
                      const width = 100 / place.lanes;
                      return (
                        <button
                          key={a.id}
                          type="button"
                          onClick={() => {
                            setSelectedId(a.id);
                          }}
                          className={cx(
                            "absolute overflow-hidden rounded-lg border-s-[3px] px-2 py-1 text-start text-xs shadow-xs",
                            "transition duration-150 hover:z-10 hover:shadow-lift motion-safe:animate-fade-in",
                            "focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-brand",
                            STATUS_STYLE[a.status],
                          )}
                          style={{
                            insetBlockStart: y(start),
                            blockSize: `${String(Math.max((end - start) * PX_PER_MIN, 18))}px`,
                            insetInlineStart: `calc(${String(place.lane * width)}% + 3px)`,
                            inlineSize: `calc(${String(width)}% - 6px)`,
                          }}
                        >
                          <span className="block truncate">
                            <bdi dir="ltr" className="font-semibold tabular-nums">
                              {formatTime(a.startAt.toMillis(), zone, locale)}–
                              {formatTime(a.endAt.toMillis(), zone, locale)}
                            </bdi>{" "}
                            {a.clientName ?? t("appointment.deletedClient")}
                          </span>
                          <span className="block truncate opacity-80">
                            {serviceName(a.serviceId)}
                            {view === "week" && staffFilter === "all"
                              ? ` · ${staff.find((s) => s.id === a.staffId)?.name ?? ""}`
                              : ""}
                          </span>
                          <span className="sr-only">{t(`status.${a.status}`)}</span>
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-ink-100 bg-ink-50/60 px-4 py-2.5 text-xs text-ink-500">
            {appointments.data && visible.length === 0 && (
              <p className="me-auto font-medium text-ink-600">{t("agenda.empty")}</p>
            )}
            <ul className="ms-auto flex flex-wrap items-center gap-x-4 gap-y-1.5" aria-label={t("appointment.status")}>
              {LEGEND.map(([status, dot]) => (
                <li key={status} className="flex items-center gap-1.5">
                  <span aria-hidden className={cx("size-2 rounded-full", dot)} />
                  {t(`status.${status}`)}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {creating && (
        <NewAppointmentDialog
          defaultDate={anchor < today ? today : anchor}
          defaultStaffId={staffFilter === "all" ? "" : staffFilter}
          onClose={() => {
            setCreating(false);
          }}
        />
      )}
      {selected && (
        <AppointmentDialog
          appointment={selected}
          onClose={() => {
            setSelectedId(null);
          }}
        />
      )}
    </div>
  );
}
