import { LANGUAGES, serviceInputSchema, type DepositRule, type Language, type ServiceInput } from "@rdvia/shared";
import { formatLocale } from "@rdvia/i18n";
import { useState, type SyntheticEvent } from "react";
import { useTranslation } from "react-i18next";
import { localized, useLoadedBusiness, type Service } from "../business/BusinessProvider";
import { PencilIcon, PlusIcon, TagIcon } from "../components/icons";
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  EmptyState,
  FORM_PANEL,
  LIST_ROW,
  ROW_ICON,
  SelectField,
  TextField,
  cx,
} from "../components/ui";
import { currentLanguage } from "../i18n";
import { describeError, run, type ShownError } from "../lib/api";
import { formatMillimes, millimesToInput, parseDinars } from "../lib/money";

export interface ServiceDraft {
  names: Record<Language, string>;
  duration: string;
  buffer: string;
  price: string;
  depositType: DepositRule["type"];
  depositAmount: string;
  depositPercent: string;
  active: boolean;
}

export function draftFrom(service?: Service): ServiceDraft {
  const deposit = service?.deposit ?? { type: "none" };
  return {
    names: { en: service?.name.en ?? "", fr: service?.name.fr ?? "", ar: service?.name.ar ?? "" },
    duration: String(service?.durationMin ?? 30),
    buffer: String(service?.bufferMin ?? 0),
    price: service ? millimesToInput(service.priceMillimes) : "",
    depositType: deposit.type,
    depositAmount: deposit.type === "fixed" ? millimesToInput(deposit.amountMillimes) : "",
    depositPercent: deposit.type === "percent" ? String(deposit.percent) : "",
    active: service?.active ?? true,
  };
}

const toInt = (s: string): number => (/^\d+$/.test(s.trim()) ? Number(s) : NaN);

/** Draft → validated service input, or the set of invalid fields (paths of the shared zod schema). */
export function parseDraft(
  draft: ServiceDraft,
): { ok: true; value: ServiceInput } | { ok: false; fields: Set<string> } {
  const name = Object.fromEntries(
    LANGUAGES.map((l) => [l, draft.names[l].trim()] as const).filter(([, v]) => v !== ""),
  );
  const deposit =
    draft.depositType === "fixed"
      ? { type: "fixed" as const, amountMillimes: parseDinars(draft.depositAmount) ?? NaN }
      : draft.depositType === "percent"
        ? { type: "percent" as const, percent: toInt(draft.depositPercent) }
        : { type: "none" as const };
  const result = serviceInputSchema.safeParse({
    name,
    durationMin: toInt(draft.duration),
    bufferMin: toInt(draft.buffer),
    priceMillimes: parseDinars(draft.price) ?? NaN,
    deposit,
    active: draft.active,
  });
  if (result.success) return { ok: true, value: result.data };
  return { ok: false, fields: new Set(result.error.issues.map((i) => String(i.path[0]))) };
}

function ServiceForm({ service, onDone }: { service?: Service; onDone: () => void }) {
  const { t } = useTranslation();
  const { businessId, business } = useLoadedBusiness();
  const [draft, setDraft] = useState(() => draftFrom(service));
  const [invalid, setInvalid] = useState<Set<string>>(new Set());
  const [error, setError] = useState<ShownError | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<ServiceDraft>) => {
    setDraft((d) => ({ ...d, ...patch }));
  };
  const fieldError = (field: string) => (invalid.has(field) ? t("common.invalidField") : null);
  // Name inputs: business language first.
  const languages = [business.defaultLanguage, ...LANGUAGES.filter((l) => l !== business.defaultLanguage)];

  async function submit(e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    const parsed = parseDraft(draft);
    if (!parsed.ok) {
      setInvalid(parsed.fields);
      return;
    }
    setInvalid(new Set());
    setBusy(true);
    setError(null);
    try {
      await run({
        type: "service.upsert",
        businessId,
        ...(service ? { serviceId: service.id } : {}),
        service: parsed.value,
      });
      onDone();
    } catch (err) {
      setError(describeError(err));
      setBusy(false);
    }
  }

  return (
    <section className={FORM_PANEL}>
      <h3 className="mb-4 text-base font-semibold text-ink-900">
        {t(service ? "services.editTitle" : "services.newTitle")}
      </h3>
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => void submit(e)} noValidate>
        {languages.map((lang, i) => (
          <TextField
            key={lang}
            label={t("services.name", { language: t(`languages.${lang}`) })}
            lang={lang}
            dir={lang === "ar" ? "rtl" : "ltr"}
            hint={i === 0 ? t("services.nameHint") : undefined}
            error={i === 0 ? fieldError("name") : null}
            value={draft.names[lang]}
            onChange={(e) => {
              set({ names: { ...draft.names, [lang]: e.target.value } });
            }}
          />
        ))}
        <TextField
          label={t("services.duration")}
          type="number"
          inputMode="numeric"
          min={5}
          step={5}
          error={fieldError("durationMin")}
          value={draft.duration}
          onChange={(e) => {
            set({ duration: e.target.value });
          }}
        />
        <TextField
          label={t("services.buffer")}
          hint={t("services.bufferHint")}
          type="number"
          inputMode="numeric"
          min={0}
          step={5}
          error={fieldError("bufferMin")}
          value={draft.buffer}
          onChange={(e) => {
            set({ buffer: e.target.value });
          }}
        />
        <TextField
          label={t("services.price")}
          inputMode="decimal"
          dir="ltr"
          error={fieldError("priceMillimes")}
          value={draft.price}
          onChange={(e) => {
            set({ price: e.target.value });
          }}
        />
        <SelectField
          label={t("services.deposit")}
          value={draft.depositType}
          onChange={(e) => {
            set({ depositType: e.target.value as DepositRule["type"] });
          }}
        >
          {(["none", "fixed", "percent"] as const).map((type) => (
            <option key={type} value={type}>
              {t(`services.depositTypes.${type}`)}
            </option>
          ))}
        </SelectField>
        {draft.depositType === "fixed" && (
          <TextField
            label={t("services.depositAmount")}
            inputMode="decimal"
            dir="ltr"
            error={fieldError("deposit")}
            value={draft.depositAmount}
            onChange={(e) => {
              set({ depositAmount: e.target.value });
            }}
          />
        )}
        {draft.depositType === "percent" && (
          <TextField
            label={t("services.depositPercent")}
            type="number"
            inputMode="numeric"
            min={1}
            max={100}
            error={fieldError("deposit")}
            value={draft.depositPercent}
            onChange={(e) => {
              set({ depositPercent: e.target.value });
            }}
          />
        )}
        <div className="sm:col-span-2">
          <Checkbox
            label={t("common.active")}
            checked={draft.active}
            onChange={(e) => {
              set({ active: e.target.checked });
            }}
          />
        </div>
        {error && (
          <div className="sm:col-span-2">
            <Alert reference={error.ref}>{t(error.key)}</Alert>
          </div>
        )}
        <div className="flex gap-3 sm:col-span-2">
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? t("common.saving") : t("common.save")}
          </Button>
          <Button onClick={onDone}>{t("common.cancel")}</Button>
        </div>
      </form>
    </section>
  );
}

/** List of services with add/edit (onboarding step and the Services page). */
export function ServicesEditor() {
  const { t } = useTranslation();
  const { services } = useLoadedBusiness();
  const [editing, setEditing] = useState<string | null>(services.length === 0 ? "new" : null);
  const lang = currentLanguage();
  const locale = formatLocale(lang);

  return (
    <div className="flex flex-col gap-3">
      {services.length === 0 && editing !== "new" && (
        <EmptyState compact icon={<TagIcon className="size-6" />} title={t("services.emptyTitle")}>
          {t("services.empty")}
        </EmptyState>
      )}
      <ul className="flex flex-col gap-2">
        {services.map((service) =>
          editing === service.id ? (
            <li key={service.id}>
              <ServiceForm
                service={service}
                onDone={() => {
                  setEditing(null);
                }}
              />
            </li>
          ) : (
            <li key={service.id} className={LIST_ROW}>
              <span aria-hidden className={cx(ROW_ICON, !service.active && "grayscale")}>
                <TagIcon className="size-4.5" />
              </span>
              <div className="me-auto min-w-0">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium text-ink-900">
                  <span className="truncate">{localized(service.name, lang)}</span>
                  {!service.active && <Badge>{t("common.inactive")}</Badge>}
                  {service.deposit.type !== "none" && <Badge tone="brand">{t("services.deposit")}</Badge>}
                </p>
                <p className="text-sm text-ink-500">
                  {t("services.summary", {
                    duration: service.durationMin,
                    price: formatMillimes(service.priceMillimes, locale),
                  })}
                </p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                icon={<PencilIcon className="size-4" />}
                onClick={() => {
                  setEditing(service.id);
                }}
              >
                {t("common.edit")}
              </Button>
            </li>
          ),
        )}
      </ul>
      {editing === "new" ? (
        <ServiceForm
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
            {t("services.add")}
          </Button>
        </div>
      )}
    </div>
  );
}
