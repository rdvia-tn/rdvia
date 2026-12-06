import {
  COLLECTIONS,
  exceptionInputSchema,
  type ExceptionInput,
  type ExceptionRecord,
  type LocalInterval,
} from "@rdvia/shared";
import { formatLocale } from "@rdvia/i18n";
import { collection, orderBy, query, type Timestamp } from "firebase/firestore";
import { useMemo, useState, type SyntheticEvent } from "react";
import { useTranslation } from "react-i18next";
import { useLoadedBusiness } from "../business/BusinessProvider";
import { Alert, Button, Card, Spinner, TextField } from "../components/ui";
import { currentLanguage } from "../i18n";
import { describeError, run, type ShownError } from "../lib/api";
import { services as firebaseServices } from "../lib/firebase";
import { useLiveQuery, type Doc } from "../lib/live";
import { formatDay, todayIn } from "../lib/time";
import { nextInterval } from "./HoursEditor";

type Exception = Doc<ExceptionRecord<Timestamp>>;

/** Draft of the form → command input, or the list of invalid fields. */
export function validateException(
  draft: ExceptionInput,
): { ok: true; value: ExceptionInput } | { ok: false; fields: Set<string> } {
  const parsed = exceptionInputSchema.safeParse({ ...draft, intervals: draft.closed ? [] : draft.intervals });
  if (parsed.success) return { ok: true, value: parsed.data };
  return { ok: false, fields: new Set(parsed.error.issues.map((i) => String(i.path[0] ?? "form"))) };
}

function ExceptionForm({ item, onDone }: { item?: Exception; onDone: () => void }) {
  const { t } = useTranslation();
  const { businessId, business } = useLoadedBusiness();
  const today = todayIn(business.timezone);
  const [draft, setDraft] = useState<ExceptionInput>(
    item
      ? { label: item.label, from: item.from, to: item.to, closed: item.closed, intervals: item.intervals }
      : { label: "", from: today, to: today, closed: true, intervals: [] },
  );
  const [invalid, setInvalid] = useState<Set<string>>(new Set());
  const [error, setError] = useState<ShownError | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<ExceptionInput>) => {
    setDraft((d) => ({ ...d, ...patch }));
  };

  async function submit(e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    const result = validateException(draft);
    if (!result.ok) {
      setInvalid(result.fields);
      return;
    }
    setInvalid(new Set());
    setBusy(true);
    setError(null);
    try {
      await run({
        type: "exception.upsert",
        businessId,
        ...(item ? { exceptionId: item.id } : {}),
        exception: result.value,
      });
      onDone();
    } catch (err) {
      setError(describeError(err));
      setBusy(false);
    }
  }

  const setInterval = (i: number, patch: Partial<LocalInterval>) => {
    set({ intervals: draft.intervals.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  };

  return (
    <Card className="border-brand/40">
      <h3 className="mb-4 font-semibold">{t(item ? "exceptions.editTitle" : "exceptions.newTitle")}</h3>
      <form className="flex flex-col gap-4" onSubmit={(e) => void submit(e)} noValidate>
        <TextField
          label={t("exceptions.label")}
          hint={t("exceptions.labelHint")}
          autoComplete="off"
          error={invalid.has("label") ? t("common.invalidField") : null}
          value={draft.label}
          onChange={(e) => {
            set({ label: e.target.value });
          }}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label={t("exceptions.from")}
            type="date"
            dir="ltr"
            error={invalid.has("from") ? t("common.invalidField") : null}
            value={draft.from}
            onChange={(e) => {
              set({ from: e.target.value, ...(draft.to < e.target.value ? { to: e.target.value } : {}) });
            }}
          />
          <TextField
            label={t("exceptions.to")}
            type="date"
            dir="ltr"
            min={draft.from}
            error={invalid.has("to") ? t("common.invalidField") : null}
            value={draft.to}
            onChange={(e) => {
              set({ to: e.target.value });
            }}
          />
        </div>
        <fieldset className="flex flex-col gap-2">
          <legend className="sr-only">{t("exceptions.special")}</legend>
          <label className="inline-flex items-center gap-2 text-sm">
            <input
              type="radio"
              className="accent-brand"
              checked={draft.closed}
              onChange={() => {
                set({ closed: true, intervals: [] });
              }}
            />
            {t("exceptions.closed")}
          </label>
          <label className="inline-flex items-center gap-2 text-sm">
            <input
              type="radio"
              className="accent-brand"
              checked={!draft.closed}
              onChange={() => {
                set({ closed: false, intervals: draft.intervals.length ? draft.intervals : [nextInterval([])] });
              }}
            />
            {t("exceptions.special")}
          </label>
        </fieldset>
        {!draft.closed && (
          <div className="flex flex-col gap-2">
            {draft.intervals.map((interval, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2">
                <label className="sr-only" htmlFor={`exc-${String(i)}-start`}>
                  {t("hours.from")}
                </label>
                <input
                  id={`exc-${String(i)}-start`}
                  type="time"
                  step={300}
                  dir="ltr"
                  value={interval.start}
                  onChange={(e) => {
                    setInterval(i, { start: e.target.value });
                  }}
                  className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
                />
                <span aria-hidden>–</span>
                <label className="sr-only" htmlFor={`exc-${String(i)}-end`}>
                  {t("hours.to")}
                </label>
                <input
                  id={`exc-${String(i)}-end`}
                  type="time"
                  step={300}
                  dir="ltr"
                  value={interval.end}
                  onChange={(e) => {
                    setInterval(i, { end: e.target.value });
                  }}
                  className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
                />
                <Button
                  variant="ghost"
                  aria-label={t("hours.removeInterval")}
                  onClick={() => {
                    set({ intervals: draft.intervals.filter((_, j) => j !== i) });
                  }}
                >
                  ✕
                </Button>
              </div>
            ))}
            {draft.intervals.length < 4 && (
              <div>
                <Button
                  variant="ghost"
                  className="text-brand"
                  onClick={() => {
                    set({ intervals: [...draft.intervals, nextInterval(draft.intervals)] });
                  }}
                >
                  + {t("hours.addInterval")}
                </Button>
              </div>
            )}
          </div>
        )}
        {(invalid.has("intervals") || invalid.has("form")) && (
          <p role="alert" className="text-xs font-medium text-red-700">
            {t("exceptions.invalid")}
          </p>
        )}
        {error && <Alert reference={error.ref}>{t(error.key)}</Alert>}
        <div className="flex gap-2">
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? t("common.saving") : t("common.save")}
          </Button>
          <Button onClick={onDone}>{t("common.cancel")}</Button>
        </div>
      </form>
    </Card>
  );
}

/** Closures and special hours over date ranges (holidays, Ramadan). They override the weekly hours. */
export function ExceptionsEditor() {
  const { t } = useTranslation();
  const { businessId } = useLoadedBusiness();
  const { db } = firebaseServices();
  const locale = formatLocale(currentLanguage());
  const q = useMemo(
    () => query(collection(db, COLLECTIONS.businesses, businessId, COLLECTIONS.exceptions), orderBy("from")),
    [db, businessId],
  );
  const list = useLiveQuery<ExceptionRecord<Timestamp>>(q);
  const [editing, setEditing] = useState<Exception | "new" | null>(null);
  const [error, setError] = useState<ShownError | null>(null);

  async function remove(id: string) {
    setError(null);
    try {
      await run({ type: "exception.delete", businessId, exceptionId: id });
    } catch (err) {
      setError(describeError(err));
    }
  }

  if (list.data === undefined) return <Spinner />;
  return (
    <div className="flex flex-col gap-3">
      {error && <Alert reference={error.ref}>{t(error.key)}</Alert>}
      {list.data.length === 0 && <p className="text-sm text-slate-600">{t("exceptions.empty")}</p>}
      <ul className="flex flex-col divide-y divide-slate-200">
        {list.data.map((e) =>
          editing !== "new" && editing?.id === e.id ? (
            <li key={e.id} className="py-2">
              <ExceptionForm
                item={e}
                onDone={() => {
                  setEditing(null);
                }}
              />
            </li>
          ) : (
            <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="flex flex-col">
                <span className="text-sm font-medium">{e.label}</span>
                <span className="text-xs text-slate-600">
                  {t("exceptions.range", { from: formatDay(e.from, locale), to: formatDay(e.to, locale) })} ·{" "}
                  <span dir="ltr">
                    {e.closed
                      ? t("exceptions.closedSummary")
                      : e.intervals.map((i) => `${i.start}–${i.end}`).join(", ")}
                  </span>
                </span>
              </span>
              <span className="flex gap-2">
                <Button
                  variant="ghost"
                  onClick={() => {
                    setEditing(e);
                  }}
                >
                  {t("common.edit")}
                </Button>
                <Button variant="danger" onClick={() => void remove(e.id)}>
                  {t("exceptions.delete")}
                </Button>
              </span>
            </li>
          ),
        )}
      </ul>
      {editing === "new" ? (
        <ExceptionForm
          onDone={() => {
            setEditing(null);
          }}
        />
      ) : (
        <div>
          <Button
            variant="primary"
            onClick={() => {
              setEditing("new");
            }}
          >
            {t("exceptions.add")}
          </Button>
        </div>
      )}
    </div>
  );
}
