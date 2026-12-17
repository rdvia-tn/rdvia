import { formatLocale } from "@rdvia/i18n";
import {
  LANGUAGES,
  REASON_CATEGORIES,
  clientInputSchema,
  normalizePhone,
  type Language,
  type Slot,
} from "@rdvia/shared";
import { useRef, useState, type SyntheticEvent } from "react";
import { useTranslation } from "react-i18next";
import { localized, useLoadedBusiness } from "../business/BusinessProvider";
import { Alert, Button, Checkbox, Modal, SelectField, Skeleton, TextField, cx } from "../components/ui";
import { currentLanguage } from "../i18n";
import { describeError, run, toApiError, type ShownError } from "../lib/api";
import { formatTime } from "../lib/time";

interface Selection {
  serviceId: string;
  staffId: string; // "" = any staff member
  date: string;
}

/** Book an appointment from the dashboard: service → staff → date → free slot (from the server) → client. */
export function NewAppointmentDialog({
  defaultDate,
  defaultStaffId,
  onClose,
}: {
  defaultDate: string;
  defaultStaffId: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { businessId, business, services, staff } = useLoadedBusiness();
  const lang = currentLanguage();
  const locale = formatLocale(lang);
  const zone = business.timezone;
  const activeServices = services.filter((s) => s.active);

  const [selection, setSelection] = useState<Selection>({ serviceId: "", staffId: defaultStaffId, date: defaultDate });
  const [slots, setSlots] = useState<Slot[] | "loading" | null>(null);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [clientLanguage, setClientLanguage] = useState<Language>(business.defaultLanguage);
  const [consent, setConsent] = useState(false);
  const [reason, setReason] = useState("");
  const [invalid, setInvalid] = useState<Set<string>>(new Set());
  const [error, setError] = useState<ShownError | null>(null);
  const [busy, setBusy] = useState(false);
  const request = useRef(0);

  const staffForService = staff.filter((s) => s.active && s.serviceIds.includes(selection.serviceId));
  const reasons = REASON_CATEGORIES[business.type];

  async function loadSlots(next: Selection) {
    setSelection(next);
    setSlot(null);
    if (!next.serviceId || !next.date) {
      setSlots(null);
      return;
    }
    const id = ++request.current;
    setSlots("loading");
    try {
      const result = await run({
        type: "availability.get",
        businessId,
        serviceId: next.serviceId,
        date: next.date,
        ...(next.staffId ? { staffId: next.staffId } : {}),
      });
      if (id === request.current) setSlots(result.slots);
    } catch (err) {
      if (id !== request.current) return;
      setSlots(null);
      setError(describeError(err));
    }
  }

  async function submit(e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!slot) {
      setInvalid(new Set(["slot"]));
      return;
    }
    const client = {
      name,
      phone: normalizePhone(phone) ?? phone.trim(),
      preferredLanguage: clientLanguage,
      consent: { whatsapp: consent },
    };
    const parsed = clientInputSchema.safeParse(client);
    const fields = new Set(parsed.success ? [] : parsed.error.issues.map((i) => String(i.path[0])));
    if (!reason) fields.add("reason");
    setInvalid(fields);
    if (!parsed.success || !reason) return;

    setBusy(true);
    setError(null);
    try {
      await run({
        type: "appointment.create",
        businessId,
        serviceId: selection.serviceId,
        staffId: slot.staffId,
        startAt: slot.startAt,
        reasonCategory: reason,
        client: parsed.data,
      });
      onClose();
    } catch (err) {
      setError(describeError(err));
      setBusy(false);
      if (toApiError(err).code === "slot_unavailable") void loadSlots(selection); // someone else took it
    }
  }

  const fieldError = (field: string) => (invalid.has(field) ? t("common.invalidField") : null);
  const staffName = (id: string) => staff.find((s) => s.id === id)?.name ?? "";

  return (
    <Modal title={t("appointment.newTitle")} onClose={onClose}>
      <form className="flex flex-col gap-4" onSubmit={(e) => void submit(e)} noValidate>
        <div className="grid gap-4 sm:grid-cols-3">
          <SelectField
            label={t("appointment.service")}
            value={selection.serviceId}
            onChange={(e) => {
              const serviceId = e.target.value;
              const keepStaff = staff.some((s) => s.id === selection.staffId && s.serviceIds.includes(serviceId));
              void loadSlots({ ...selection, serviceId, staffId: keepStaff ? selection.staffId : "" });
            }}
          >
            <option value="" disabled>
              —
            </option>
            {activeServices.map((s) => (
              <option key={s.id} value={s.id}>
                {localized(s.name, lang)}
              </option>
            ))}
          </SelectField>
          <SelectField
            label={t("appointment.staff")}
            value={selection.staffId}
            disabled={!selection.serviceId}
            onChange={(e) => {
              void loadSlots({ ...selection, staffId: e.target.value });
            }}
          >
            <option value="">{t("appointment.anyStaff")}</option>
            {staffForService.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </SelectField>
          <TextField
            label={t("appointment.date")}
            type="date"
            dir="ltr"
            value={selection.date}
            onChange={(e) => {
              void loadSlots({ ...selection, date: e.target.value });
            }}
          />
        </div>

        {selection.serviceId && (
          <fieldset>
            <legend className="mb-2 text-sm font-medium text-ink-700">{t("appointment.slots")}</legend>
            {slots === "loading" && (
              <div role="status" className="flex flex-wrap gap-2">
                <span className="sr-only">{t("appointment.loadingSlots")}</span>
                {Array.from({ length: 6 }, (_, i) => (
                  <Skeleton key={i} className="h-9 w-16" />
                ))}
              </div>
            )}
            {Array.isArray(slots) && slots.length === 0 && (
              <p className="text-sm text-ink-500">{t("appointment.noSlots")}</p>
            )}
            {Array.isArray(slots) && slots.length > 0 && (
              <div className="flex max-h-48 flex-wrap gap-2 overflow-y-auto p-0.5">
                {slots.map((s) => {
                  const chosen = slot?.staffId === s.staffId && slot.startAt === s.startAt;
                  return (
                    <button
                      key={`${s.staffId}-${s.startAt}`}
                      type="button"
                      aria-pressed={chosen}
                      onClick={() => {
                        setSlot(s);
                        setInvalid((f) => new Set([...f].filter((x) => x !== "slot")));
                      }}
                      className={cx(
                        "rounded-lg border px-3 py-1.5 text-sm font-medium tabular-nums transition duration-150",
                        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand",
                        chosen
                          ? "border-brand bg-brand text-white shadow-brand"
                          : "border-ink-200 bg-white text-ink-700 hover:border-brand hover:bg-brand-50",
                      )}
                    >
                      <span dir="ltr">{formatTime(Date.parse(s.startAt), zone, locale)}</span>
                      {!selection.staffId && <span className="ms-1 opacity-80">· {staffName(s.staffId)}</span>}
                    </button>
                  );
                })}
              </div>
            )}
            {invalid.has("slot") && (
              <p className="mt-1 text-xs font-medium text-red-700">{t("appointment.pickSlot")}</p>
            )}
          </fieldset>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label={t("appointment.clientName")}
            autoComplete="off"
            error={fieldError("name")}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
            }}
          />
          <TextField
            label={t("appointment.clientPhone")}
            hint={t("appointment.clientPhoneHint")}
            type="tel"
            dir="ltr"
            autoComplete="off"
            error={fieldError("phone")}
            value={phone}
            onChange={(e) => {
              setPhone(e.target.value);
            }}
          />
          <SelectField
            label={t("appointment.clientLanguage")}
            value={clientLanguage}
            onChange={(e) => {
              setClientLanguage(e.target.value as Language);
            }}
          >
            {LANGUAGES.map((l) => (
              <option key={l} value={l} lang={l}>
                {t(`languages.${l}`)}
              </option>
            ))}
          </SelectField>
          <SelectField
            label={t("appointment.reason")}
            hint={t("appointment.reasonHint")}
            error={fieldError("reason")}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
            }}
          >
            <option value="" disabled>
              —
            </option>
            {reasons.map((r) => (
              <option key={r} value={r}>
                {t(`reasons.${r}`)}
              </option>
            ))}
          </SelectField>
        </div>
        <Checkbox
          label={t("appointment.consentWhatsapp")}
          checked={consent}
          onChange={(e) => {
            setConsent(e.target.checked);
          }}
        />
        {error && <Alert reference={error.ref}>{t(error.key)}</Alert>}
        <div className="flex flex-wrap gap-3 border-t border-ink-100 pt-4">
          <Button type="submit" variant="primary" disabled={busy}>
            {t("appointment.create")}
          </Button>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
        </div>
      </form>
    </Modal>
  );
}
