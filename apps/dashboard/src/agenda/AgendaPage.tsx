import { formatLocale } from "@rdvia/i18n";
import { businessIntervals, staffIntervals, type ScheduleContext } from "@rdvia/scheduling";
import { COLLECTIONS, type AppointmentRecord, type ExceptionRecord } from "@rdvia/shared";
import { collection, doc, orderBy, query, Timestamp, where } from "firebase/firestore";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { localized, useLoadedBusiness, type Staff } from "../business/BusinessProvider";
import { Alert, Button, cx, SelectField } from "../components/ui";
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
  confirmed: "border-brand bg-brand-soft text-brand-dark",
  pending_deposit: "border-amber-500 bg-amber-50 text-amber-900",
  completed: "border-slate-400 bg-slate-100 text-slate-700",
  no_show: "border-red-400 bg-red-50 text-red-800",
  cancelled: "border-slate-300 bg-white text-slate-500 line-through",
};

const hhmm = (minutes: number): string =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

export function AgendaPage() {
  const { t } = useTranslation();
  const { businessId, business, services, staff } = useLoadedBusiness();
  const { db } = firebaseServices();
  const zone = business.timezone;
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

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="me-auto">
          <h1 className="text-2xl font-semibold">{t("agenda.title")}</h1>
          <p className="text-sm text-slate-600" aria-live="polite">
            {heading}
          </p>
        </div>
        <div className="flex items-center gap-1" role="group" aria-label={t("agenda.view")}>
          {(["day", "week"] as const).map((v) => (
            <Button
              key={v}
              variant={view === v ? "primary" : "secondary"}
              aria-pressed={view === v}
              onClick={() => {
                setView(v);
              }}
            >
              {t(`agenda.${v}`)}
            </Button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <Button
            aria-label={t("agenda.previous")}
            onClick={() => {
              setAnchor(addDays(anchor, -step));
            }}
          >
            <span aria-hidden className="rtl:-scale-x-100">
              ‹
            </span>
          </Button>
          <Button
            onClick={() => {
              setAnchor(todayIn(zone));
            }}
          >
            {t("agenda.today")}
          </Button>
          <Button
            aria-label={t("agenda.next")}
            onClick={() => {
              setAnchor(addDays(anchor, step));
            }}
          >
            <span aria-hidden className="rtl:-scale-x-100">
              ›
            </span>
          </Button>
        </div>
        <div className="w-44">
          <SelectField
            label={t("agenda.staffFilter")}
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
          </SelectField>
        </div>
        <Button
          variant="primary"
          onClick={() => {
            setCreating(true);
          }}
        >
          + {t("agenda.newAppointment")}
        </Button>
      </div>

      {appointments.error && <Alert>{t("errors.generic")}</Alert>}
      {activeStaff.length === 0 ? (
        <p className="text-sm text-slate-600">{t("agenda.noStaff")}</p>
      ) : (
        <>
          {appointments.data && visible.length === 0 && <p className="text-sm text-slate-600">{t("agenda.empty")}</p>}
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <div
              className="grid min-w-max"
              style={{ gridTemplateColumns: `3.5rem repeat(${String(columns.length)}, minmax(9rem, 1fr))` }}
            >
              <div className="sticky top-0 border-b border-slate-200 bg-white" />
              {columns.map((col) => (
                <div
                  key={col.key}
                  className={cx(
                    "border-b border-s border-slate-200 px-2 py-2 text-center text-sm font-semibold",
                    col.date === todayIn(zone) && view === "week" && "text-brand",
                  )}
                >
                  {col.label}
                </div>
              ))}

              <div className="relative" style={{ blockSize: `${String(height)}px` }} aria-hidden>
                {hours.map((m) => (
                  <span
                    key={m}
                    className="absolute end-2 -translate-y-1/2 text-xs text-slate-500 tabular-nums"
                    style={{ insetBlockStart: y(m) }}
                    dir="ltr"
                  >
                    {m < bounds.end ? hhmm(m) : ""}
                  </span>
                ))}
              </div>

              {columnData.map(({ col, open, blocks }) => {
                const lanes = layoutLanes(blocks.map((b) => ({ id: b.appointment.id, start: b.start, end: b.end })));
                return (
                  <div
                    key={col.key}
                    className="relative border-s border-slate-200 bg-slate-100"
                    style={{ blockSize: `${String(height)}px` }}
                  >
                    {open.length === 0 && (
                      <span className="absolute inset-x-0 top-2 text-center text-xs text-slate-500">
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
                        className="absolute inset-x-0 border-t border-slate-200"
                        style={{ insetBlockStart: y(m) }}
                      />
                    ))}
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
                            "absolute overflow-hidden rounded-md border-s-4 px-1.5 py-0.5 text-start text-xs shadow-xs",
                            "focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-brand",
                            STATUS_STYLE[a.status],
                          )}
                          style={{
                            insetBlockStart: y(start),
                            blockSize: `${String(Math.max((end - start) * PX_PER_MIN, 18))}px`,
                            insetInlineStart: `calc(${String(place.lane * width)}% + 2px)`,
                            inlineSize: `calc(${String(width)}% - 4px)`,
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
        </>
      )}

      {creating && (
        <NewAppointmentDialog
          defaultDate={anchor < todayIn(zone) ? todayIn(zone) : anchor}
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
