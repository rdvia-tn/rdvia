import { staffInputSchema, type WeeklyHours } from "@rdvia/shared";
import { useState, type SyntheticEvent } from "react";
import { useTranslation } from "react-i18next";
import { localized, useLoadedBusiness, type Staff } from "../business/BusinessProvider";
import { Alert, Button, Card, Checkbox, TextField } from "../components/ui";
import { currentLanguage } from "../i18n";
import { describeError, run, type ShownError } from "../lib/api";
import { HoursEditor } from "./HoursEditor";

function StaffForm({ member, onDone }: { member?: Staff; onDone: () => void }) {
  const { t } = useTranslation();
  const { businessId, business, services } = useLoadedBusiness();
  const lang = currentLanguage();
  const [name, setName] = useState(member?.name ?? "");
  const [serviceIds, setServiceIds] = useState<string[]>(
    member?.serviceIds ?? services.filter((s) => s.active).map((s) => s.id),
  );
  const [customHours, setCustomHours] = useState<WeeklyHours | null>(member?.hours ?? null);
  const [active, setActive] = useState(member?.active ?? true);
  const [invalid, setInvalid] = useState<Set<string>>(new Set());
  const [error, setError] = useState<ShownError | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    const parsed = staffInputSchema.safeParse({ name, serviceIds, hours: customHours, active });
    if (!parsed.success) {
      setInvalid(new Set(parsed.error.issues.map((i) => String(i.path[0]))));
      return;
    }
    setInvalid(new Set());
    setBusy(true);
    setError(null);
    try {
      await run({ type: "staff.upsert", businessId, ...(member ? { staffId: member.id } : {}), staff: parsed.data });
      onDone();
    } catch (err) {
      setError(describeError(err));
      setBusy(false);
    }
  }

  return (
    <Card className="border-brand/40">
      <h3 className="mb-4 font-semibold">{t(member ? "staff.editTitle" : "staff.newTitle")}</h3>
      <form className="flex flex-col gap-4" onSubmit={(e) => void submit(e)} noValidate>
        <TextField
          label={t("staff.name")}
          autoComplete="off"
          error={invalid.has("name") ? t("common.invalidField") : null}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
          }}
        />
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium text-slate-800">{t("staff.services")}</legend>
          {services.length === 0 && <p className="text-sm text-slate-600">{t("staff.noServices")}</p>}
          {services.map((service) => (
            <Checkbox
              key={service.id}
              label={localized(service.name, lang)}
              checked={serviceIds.includes(service.id)}
              onChange={(e) => {
                setServiceIds((ids) =>
                  e.target.checked ? [...ids, service.id] : ids.filter((id) => id !== service.id),
                );
              }}
            />
          ))}
        </fieldset>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium text-slate-800">{t("staff.hours")}</legend>
          <label className="inline-flex items-center gap-2 text-sm">
            <input
              type="radio"
              className="accent-brand"
              checked={customHours === null}
              onChange={() => {
                setCustomHours(null);
              }}
            />
            {t("staff.hoursBusiness")}
          </label>
          <label className="inline-flex items-center gap-2 text-sm">
            <input
              type="radio"
              className="accent-brand"
              checked={customHours !== null}
              onChange={() => {
                setCustomHours(business.openingHours);
              }}
            />
            {t("staff.hoursCustom")}
          </label>
          {customHours && (
            <HoursEditor value={customHours} onChange={setCustomHours} idPrefix={`staff-${member?.id ?? "new"}`} />
          )}
        </fieldset>
        <Checkbox
          label={t("common.active")}
          checked={active}
          onChange={(e) => {
            setActive(e.target.checked);
          }}
        />
        {error && <Alert reference={error.ref}>{t(error.key)}</Alert>}
        <div className="flex gap-3">
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? t("common.saving") : t("common.save")}
          </Button>
          <Button onClick={onDone}>{t("common.cancel")}</Button>
        </div>
      </form>
    </Card>
  );
}

/** List of staff with add/edit (onboarding step and the Staff page). */
export function StaffEditor() {
  const { t } = useTranslation();
  const { staff } = useLoadedBusiness();
  const [editing, setEditing] = useState<string | null>(staff.length === 0 ? "new" : null);

  return (
    <div className="flex flex-col gap-3">
      {staff.length === 0 && editing !== "new" && <p className="text-sm text-slate-600">{t("staff.empty")}</p>}
      <ul className="flex flex-col gap-2">
        {staff.map((member) =>
          editing === member.id ? (
            <li key={member.id}>
              <StaffForm
                member={member}
                onDone={() => {
                  setEditing(null);
                }}
              />
            </li>
          ) : (
            <li
              key={member.id}
              className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-3"
            >
              <div>
                <p className="font-medium">
                  {member.name}
                  {!member.active && (
                    <span className="ms-2 rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">
                      {t("common.inactive")}
                    </span>
                  )}
                </p>
                <p className="text-sm text-slate-600">
                  {t("staff.servicesCount", { value: member.serviceIds.length })} ·{" "}
                  {member.hours ? t("staff.hoursCustom") : t("staff.hoursBusiness")}
                </p>
              </div>
              <Button
                variant="ghost"
                onClick={() => {
                  setEditing(member.id);
                }}
              >
                {t("common.edit")}
              </Button>
            </li>
          ),
        )}
      </ul>
      {editing === "new" ? (
        <StaffForm
          onDone={() => {
            setEditing(null);
          }}
        />
      ) : (
        <div>
          <Button
            onClick={() => {
              setEditing("new");
            }}
          >
            + {t("staff.add")}
          </Button>
        </div>
      )}
    </div>
  );
}
