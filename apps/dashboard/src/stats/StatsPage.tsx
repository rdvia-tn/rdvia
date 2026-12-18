import { formatLocale } from "@rdvia/i18n";
import { APPOINTMENT_STATUSES, CHANNELS } from "@rdvia/shared";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLoadedBusiness } from "../business/BusinessProvider";
import { ChartIcon } from "../components/icons";
import { Alert, Button, Card, EmptyState, PageHeader, SelectField, Skeleton, TextField } from "../components/ui";
import { currentLanguage } from "../i18n";
import { describeError, type ShownError } from "../lib/api";
import { formatMillimes } from "../lib/money";
import { todayIn } from "../lib/time";
import { fetchStats, SAMPLE_DATA, type StatsFetcher } from "./data";
import {
  barWidth,
  isEmptyStats,
  PERIOD_PRESETS,
  periodError,
  presetRange,
  STATS_SOURCES,
  type BusinessStats,
  type PeriodPreset,
} from "./logic";

type Selection = PeriodPreset | "custom";

interface Result {
  key: string;
  stats?: BusinessStats;
  error?: ShownError;
}

/** Owner page: the business numbers for a period. The route is owner-only. */
export function StatsPage() {
  const { businessId, business } = useLoadedBusiness();
  return <StatsScreen businessId={businessId} timezone={business.timezone} />;
}

/** The page without the business context: its data comes from `fetcher`, which the tests replace. */
export function StatsScreen({
  businessId,
  timezone,
  fetcher = fetchStats,
  sample = SAMPLE_DATA,
}: {
  businessId: string;
  timezone: string;
  fetcher?: StatsFetcher;
  sample?: boolean;
}) {
  const { t } = useTranslation();
  const locale = formatLocale(currentLanguage());
  const today = todayIn(timezone);
  const [selection, setSelection] = useState<Selection>("last30");
  const [custom, setCustom] = useState(() => presetRange("last30", today));
  const range = selection === "custom" ? custom : presetRange(selection, today);
  const problem = periodError(range.from, range.to);
  const [attempt, setAttempt] = useState(0); // "Try again" asks for the same period once more
  const key = `${businessId}|${range.from}|${range.to}|${String(attempt)}`;
  const [result, setResult] = useState<Result | null>(null);

  useEffect(() => {
    if (problem) return;
    let live = true;
    fetcher(businessId, range.from, range.to).then(
      (stats) => {
        if (live) setResult({ key, stats });
      },
      (err: unknown) => {
        if (live) setResult({ key, error: describeError(err) });
      },
    );
    return () => {
      live = false;
    };
  }, [fetcher, businessId, range.from, range.to, key, problem]);

  // The result belongs to the period it was asked for: another period shows the spinner until its own arrives.
  const current = !problem && result?.key === key ? result : null;

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5">
      <PageHeader title={t("stats.title")} description={t("stats.intro")} />
      {sample && <Alert tone="warning">{t("stats.sampleBanner")}</Alert>}
      <Card>
        <div className="flex flex-wrap items-start gap-4">
          <SelectField
            label={t("stats.period")}
            value={selection}
            onChange={(e) => {
              const next = e.target.value as Selection;
              // Custom dates start from the period on screen, not from whatever was typed the last time.
              if (next === "custom") setCustom(range);
              setSelection(next);
            }}
          >
            {PERIOD_PRESETS.map((preset) => (
              <option key={preset} value={preset}>
                {t(`stats.presets.${preset}`)}
              </option>
            ))}
            <option value="custom">{t("stats.presets.custom")}</option>
          </SelectField>
          {selection === "custom" && (
            <>
              <TextField
                label={t("stats.from")}
                type="date"
                value={custom.from}
                aria-invalid={problem ? true : undefined}
                onChange={(e) => {
                  setCustom({ ...custom, from: e.target.value });
                }}
              />
              <TextField
                label={t("stats.to")}
                type="date"
                value={custom.to}
                aria-invalid={problem ? true : undefined}
                onChange={(e) => {
                  setCustom({ ...custom, to: e.target.value });
                }}
              />
            </>
          )}
        </div>
        {problem && (
          <div className="mt-4">
            <Alert>{t(`stats.periodErrors.${problem}`)}</Alert>
          </div>
        )}
      </Card>
      {/* Announced politely when the figures arrive or the period changes. */}
      <div aria-live="polite" aria-busy={!problem && !current} className="flex flex-col gap-5">
        {!problem && !current && <StatsSkeleton label={t("stats.loading")} />}
        {current?.error && (
          <div className="flex flex-col items-start gap-3">
            <Alert reference={current.error.ref}>{t(current.error.key)}</Alert>
            <Button
              onClick={() => {
                setResult(null);
                setAttempt((n) => n + 1);
              }}
            >
              {t("stats.retry")}
            </Button>
          </div>
        )}
        {current?.stats &&
          (isEmptyStats(current.stats) ? (
            <Card>
              <EmptyState compact icon={<ChartIcon className="size-6" />} title={t("stats.emptyTitle")}>
                {t("stats.empty")}
              </EmptyState>
            </Card>
          ) : (
            <StatsResults stats={current.stats} locale={locale} />
          ))}
      </div>
    </div>
  );
}

/** Grey blocks where the figures will be, with the text for screen readers. */
function StatsSkeleton({ label }: { label: string }) {
  return (
    <div className="flex flex-col gap-5">
      <span className="sr-only">{label}</span>
      <div aria-hidden className="grid gap-4 sm:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <Card key={i}>
            <Skeleton className="h-4 w-28" />
            <Skeleton className="mt-3 h-8 w-24" />
            <Skeleton className="mt-3 h-3 w-40" />
          </Card>
        ))}
      </div>
    </div>
  );
}

function StatsResults({ stats, locale }: { stats: BusinessStats; locale: string }) {
  const { t } = useTranslation();
  const count = new Intl.NumberFormat(locale);
  const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 });
  const { attendance, deposits, appointments } = stats;

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-3">
        <Kpi label={t("stats.bookings")} value={count.format(appointments.total)} hint={t("stats.bookingsHint")} />
        <Kpi
          label={t("stats.noShowRate")}
          value={attendance.noShowRate === null ? "–" : percent.format(attendance.noShowRate)}
          hint={
            attendance.noShowRate === null
              ? t("stats.noShowNone")
              : t("stats.noShowHint", {
                  noShows: count.format(attendance.noShows),
                  total: count.format(attendance.completed + attendance.noShows),
                })
          }
        />
        <Kpi
          label={t("stats.deposits")}
          value={formatMillimes(deposits.collectedMillimes, locale)}
          hint={t("stats.depositsHint", {
            paid: count.format(deposits.paid),
            requested: count.format(deposits.requested),
          })}
        />
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <Breakdown
          title={t("stats.byChannel")}
          rows={CHANNELS.map((channel) => ({
            key: channel,
            label: t(`channels.${channel}`),
            value: appointments.byChannel[channel],
          }))}
          format={count}
        />
        <Breakdown
          title={t("stats.bySource")}
          rows={STATS_SOURCES.map((source) => ({
            key: source,
            label: t(`stats.sources.${source}`),
            value: appointments.bySource[source],
          }))}
          format={count}
        />
        <Breakdown
          title={t("stats.byStatus")}
          rows={APPOINTMENT_STATUSES.map((status) => ({
            key: status,
            label: t(`status.${status}`),
            value: appointments.byStatus[status],
          }))}
          format={count}
        />
      </div>
    </>
  );
}

function Kpi({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <Card>
      <h2 className="text-sm font-medium text-ink-500">{label}</h2>
      <p className="mt-1 text-3xl font-semibold tabular-nums">{value}</p>
      <p className="mt-1 text-xs text-ink-500">{hint}</p>
    </Card>
  );
}

/** A list of labelled counts with a bar each. The bar is decoration: the number is always written. */
function Breakdown({
  title,
  rows,
  format,
}: {
  title: string;
  rows: { key: string; label: string; value: number }[];
  format: Intl.NumberFormat;
}) {
  const max = Math.max(0, ...rows.map((row) => row.value));
  return (
    <Card>
      <h2 className="mb-3 font-semibold">{title}</h2>
      <ul className="flex flex-col gap-3">
        {rows.map((row) => (
          <li key={row.key}>
            <div className="flex items-baseline justify-between gap-2 text-sm">
              <span>{row.label}</span>
              <span className="font-medium tabular-nums">{format.format(row.value)}</span>
            </div>
            <div className="mt-1 h-2 rounded-full bg-ink-100" aria-hidden>
              <div className="h-2 rounded-full bg-brand" style={{ width: `${String(barWidth(row.value, max))}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}
