import { WEEKDAYS, weeklyHoursSchema, type LocalInterval, type WeeklyHours, type Weekday } from "@rdvia/shared";
import { useTranslation } from "react-i18next";
import { CloseIcon, PlusIcon } from "../components/icons";
import { Button, IconButton, Switch, TIME_INPUT, cx } from "../components/ui";

type DayKey = keyof WeeklyHours;
const key = (day: Weekday): DayKey => String(day) as DayKey;

/** Weekdays whose intervals fail the shared schema (overlap, end before start, not on a 5-minute mark). */
export function invalidDays(hours: WeeklyHours): Set<string> {
  const result = weeklyHoursSchema.safeParse(hours);
  if (result.success) return new Set();
  return new Set(result.error.issues.map((i) => String(i.path[0])));
}

/** Next interval to add to a day: after the last one, or a default working morning. */
export function nextInterval(intervals: readonly LocalInterval[]): LocalInterval {
  const last = intervals[intervals.length - 1];
  if (!last) return { start: "09:00", end: "17:00" };
  const [h = 0, m = 0] = last.end.split(":").map(Number);
  const start = Math.min(h * 60 + m + 60, 22 * 60);
  const fmt = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
  return { start: fmt(start), end: fmt(Math.min(start + 4 * 60, 23 * 60 + 55)) };
}

/** Weekly hours editor: per day, open/closed and up to 4 periods. Times use 5-minute steps. */
export function HoursEditor({
  value,
  onChange,
  idPrefix,
}: {
  value: WeeklyHours;
  onChange: (next: WeeklyHours) => void;
  idPrefix: string;
}) {
  const { t } = useTranslation();
  const invalid = invalidDays(value);

  const setDay = (day: Weekday, intervals: LocalInterval[]) => {
    // A closed day is left out (the schema treats a missing day as closed).
    const others = Object.entries(value).filter(([k]) => k !== key(day));
    onChange(Object.fromEntries(intervals.length ? [...others, [key(day), intervals]] : others));
  };

  return (
    <div className="flex flex-col divide-y divide-ink-100">
      {WEEKDAYS.map((day) => {
        const intervals = value[key(day)] ?? [];
        const open = intervals.length > 0;
        return (
          <fieldset key={day} className="flex flex-col gap-2 py-3.5 sm:flex-row sm:items-start">
            <legend className="sr-only">{t(`hours.weekdays.${key(day)}`)}</legend>
            <div className="flex w-52 shrink-0 items-center justify-between gap-2 sm:pt-1.5">
              <span className={cx("text-sm font-semibold", open ? "text-ink-900" : "text-ink-400")} aria-hidden>
                {t(`hours.weekdays.${key(day)}`)}
              </span>
              <Switch
                label={open ? t("hours.open") : t("hours.closed")}
                checked={open}
                onChange={(e) => {
                  setDay(day, e.target.checked ? [nextInterval([])] : []);
                }}
                aria-label={`${t(`hours.weekdays.${key(day)}`)}: ${t("hours.open")}`}
              />
            </div>
            <div className="flex flex-1 flex-col gap-2">
              {intervals.map((interval, i) => (
                <div key={i} className="flex flex-wrap items-center gap-1 sm:gap-2">
                  <label className="sr-only" htmlFor={`${idPrefix}-${key(day)}-${String(i)}-start`}>
                    {t("hours.from")}
                  </label>
                  <input
                    id={`${idPrefix}-${key(day)}-${String(i)}-start`}
                    type="time"
                    step={300}
                    dir="ltr"
                    value={interval.start}
                    onChange={(e) => {
                      setDay(
                        day,
                        intervals.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)),
                      );
                    }}
                    className={TIME_INPUT}
                  />
                  <span aria-hidden className="text-ink-300">
                    –
                  </span>
                  <label className="sr-only" htmlFor={`${idPrefix}-${key(day)}-${String(i)}-end`}>
                    {t("hours.to")}
                  </label>
                  <input
                    id={`${idPrefix}-${key(day)}-${String(i)}-end`}
                    type="time"
                    step={300}
                    dir="ltr"
                    value={interval.end}
                    onChange={(e) => {
                      setDay(
                        day,
                        intervals.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)),
                      );
                    }}
                    className={TIME_INPUT}
                  />
                  <IconButton
                    aria-label={t("hours.removeInterval")}
                    onClick={() => {
                      setDay(
                        day,
                        intervals.filter((_, j) => j !== i),
                      );
                    }}
                  >
                    <CloseIcon className="size-4" />
                  </IconButton>
                </div>
              ))}
              {open && intervals.length < 4 && (
                <div>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-brand hover:text-brand-dark"
                    icon={<PlusIcon className="size-4" />}
                    onClick={() => {
                      setDay(day, [...intervals, nextInterval(intervals)]);
                    }}
                  >
                    {t("hours.addInterval")}
                  </Button>
                </div>
              )}
              {invalid.has(key(day)) && (
                <p role="alert" className="text-xs font-medium text-red-700">
                  {t("hours.invalid")}
                </p>
              )}
            </div>
          </fieldset>
        );
      })}
    </div>
  );
}
