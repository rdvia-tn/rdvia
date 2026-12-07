import { effectiveSettings } from "@rdvia/shared";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useLoadedBusiness } from "../business/BusinessProvider";
import { Alert, Button, Checkbox } from "../components/ui";
import { describeError, run, type ShownError } from "../lib/api";

/** WhatsApp calls answered by the assistant, and call recordings (business settings, ADR-0011). */
export function CallsForm() {
  const { t } = useTranslation();
  const { businessId, business } = useLoadedBusiness();
  const initial = effectiveSettings(business.settings).voice;
  const [enabled, setEnabled] = useState(initial.enabled);
  const [recordCalls, setRecordCalls] = useState(initial.recordCalls);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ShownError | null>(null);
  const [saved, setSaved] = useState(false);

  async function save() {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await run({
        type: "business.setSettings",
        businessId,
        settings: { ...effectiveSettings(business.settings), voice: { enabled, recordCalls } },
      });
      setSaved(true);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <Checkbox
          label={t("calls.enabled")}
          checked={enabled}
          aria-describedby="calls-enabled-hint"
          onChange={(e) => {
            setEnabled(e.target.checked);
            setSaved(false);
          }}
        />
        <p id="calls-enabled-hint" className="ms-6 text-sm text-slate-600">
          {t("calls.enabledHint")}
        </p>
      </div>
      <div className="flex flex-col gap-1">
        <Checkbox
          label={t("calls.record")}
          checked={recordCalls}
          aria-describedby="calls-record-hint"
          onChange={(e) => {
            setRecordCalls(e.target.checked);
            setSaved(false);
          }}
        />
        <p id="calls-record-hint" className="ms-6 text-sm text-slate-600">
          {t("calls.recordHint")}
        </p>
      </div>
      {error && <Alert reference={error.ref}>{t(error.key)}</Alert>}
      <div className="flex items-center gap-3">
        <Button variant="primary" disabled={busy} onClick={() => void save()}>
          {busy ? t("common.saving") : t("common.save")}
        </Button>
        {saved && (
          <span role="status" className="text-sm text-brand">
            {t("common.saved")}
          </span>
        )}
      </div>
    </div>
  );
}
