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
import { CalendarIcon, CloseIcon, PencilIcon, PlusIcon, TrashIcon } from "../components/icons";
import {
  Alert,
  Badge,
  Button,
  EmptyState,
  FORM_PANEL,
  IconButton,
  LIST_ROW,
  ROW_ICON,
  Radio,
  Spinner,
  TextField,
  TIME_INPUT,
} from "../components/ui";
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
    <section className={FORM_PANEL}>
      <h3 className="mb-4 text-base font-semibold text-ink-900">
        {t(item ? "exceptions.editTitle" : "exceptions.newTitle")}
      </h3>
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
          <Radio
            label={t("exceptions.closed")}
            checked={draft.closed}
            onChange={() => {
              set({ closed: true, intervals: [] });
            }}
          />
          <Radio
            label={t("exceptions.special")}
            checked={!draft.closed}
            onChange={() => {
              set({ closed: false, intervals: draft.intervals.length ? draft.intervals : [nextInterval([])] });
            }}
          />
        </fieldset>
        {!draft.closed && (
          <div className="flex flex-col gap-2">
            {draft.intervals.map((interval, i) => (
              <div key={i} className="flex flex-wrap items-center gap-1 sm:gap-2">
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
                  className={TIME_INPUT}
                />
                <span aria-hidden className="text-ink-300">
                  –
                </span>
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
                  className={TIME_INPUT}
                />
                <IconButton
                  aria-label={t("hours.removeInterval")}
                  onClick={() => {
                    set({ intervals: draft.intervals.filter((_, j) => j !== i) });
                  }}
                >
                  <CloseIcon className="size-4" />
                </IconButton>
              </div>
            ))}
            {draft.intervals.length < 4 && (
              <div>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-brand hover:text-brand-dark"
                  icon={<PlusIcon className="size-4" />}
                  onClick={() => {
                    set({ intervals: [...draft.intervals, nextInterval(draft.intervals)] });
                  }}
                >
                  {t("hours.addInterval")}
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
    </section>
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
      {list.data.length === 0 && editing !== "new" && (
        <EmptyState compact icon={<CalendarIcon className="size-6" />} title={t("exceptions.emptyTitle")}>
          {t("exceptions.empty")}
        </EmptyState>
      )}
      <ul className="flex flex-col gap-2">
        {list.data.map((e) =>
          editing !== "new" && editing?.id === e.id ? (
            <li key={e.id}>
              <ExceptionForm
                item={e}
                onDone={() => {
                  setEditing(null);
                }}
              />
            </li>
          ) : (
            <li key={e.id} className={`${LIST_ROW} flex-wrap`}>
              <span aria-hidden className={ROW_ICON}>
                <CalendarIcon className="size-4.5" />
              </span>
              <span className="me-auto flex min-w-0 flex-col gap-0.5">
                <span className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink-900">
                  {e.label}
                  {e.closed ? (
                    <Badge tone="danger">{t("exceptions.closedSummary")}</Badge>
                  ) : (
                    <Badge tone="info">
                      <span dir="ltr">{e.intervals.map((i) => `${i.start}–${i.end}`).join(", ")}</span>
                    </Badge>
                  )}
                </span>
                <span className="text-xs text-ink-500">
                  {t("exceptions.range", { from: formatDay(e.from, locale), to: formatDay(e.to, locale) })}
                </span>
              </span>
              <span className="flex gap-1.5">
                <Button
                  variant="ghost"
                  size="sm"
                  icon={<PencilIcon className="size-4" />}
                  onClick={() => {
                    setEditing(e);
                  }}
                >
                  {t("common.edit")}
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  icon={<TrashIcon className="size-4" />}
                  onClick={() => void remove(e.id)}
                >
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
            icon={<PlusIcon className="size-4" />}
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
