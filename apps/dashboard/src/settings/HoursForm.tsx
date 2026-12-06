import { weeklyHoursSchema, type WeeklyHours } from "@rdvia/shared";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useLoadedBusiness } from "../business/BusinessProvider";
import { Alert, Button } from "../components/ui";
import { describeError, run, type ShownError } from "../lib/api";
import { HoursEditor } from "./HoursEditor";

/** Opening hours of the business with a save button. `onSaved` runs after a successful save. */
export function HoursForm({
  submitLabel,
  onSaved,
  extra,
  disabled = false,
}: {
  submitLabel?: string;
  onSaved?: () => Promise<void> | void;
  extra?: ReactNode;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const { businessId, business } = useLoadedBusiness();
  const [hours, setHours] = useState<WeeklyHours>(business.openingHours);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ShownError | null>(null);
  const [saved, setSaved] = useState(false);
  const valid = weeklyHoursSchema.safeParse(hours).success;

  async function save() {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await run({ type: "business.setOpeningHours", businessId, openingHours: hours });
      await onSaved?.();
      setSaved(true);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <HoursEditor
        value={hours}
        onChange={(next) => {
          setHours(next);
          setSaved(false);
        }}
        idPrefix="business-hours"
      />
      {error && <Alert reference={error.ref}>{t(error.key)}</Alert>}
      <div className="flex flex-wrap items-center gap-3">
        {extra}
        <Button variant="primary" disabled={disabled || busy || !valid} onClick={() => void save()}>
          {busy ? t("common.saving") : (submitLabel ?? t("common.save"))}
        </Button>
        {saved && !onSaved && (
          <span role="status" className="text-sm text-brand">
            {t("common.saved")}
          </span>
        )}
      </div>
    </div>
  );
}
