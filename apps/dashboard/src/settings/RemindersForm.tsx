import {
  DEPOSIT_HOLD_CHOICES,
  effectiveSettings,
  MAX_REMINDERS,
  REMINDER_OFFSET_CHOICES,
  type DepositHold,
  type ReminderOffset,
} from "@rdvia/shared";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useLoadedBusiness } from "../business/BusinessProvider";
import { Alert, Button, Checkbox, SavedNote, SectionTitle, SelectField, cx } from "../components/ui";
import { describeError, run, type ShownError } from "../lib/api";

/** Toggle an offset, keeping the list sorted from the earliest reminder (largest offset) to the latest. */
export function toggleOffset(current: readonly ReminderOffset[], offset: ReminderOffset): ReminderOffset[] {
  const next = current.includes(offset) ? current.filter((o) => o !== offset) : [...current, offset];
  return next.sort((a, b) => b - a);
}

/** Reminder offsets and the deposit hold duration (business settings). */
export function RemindersForm() {
  const { t } = useTranslation();
  const { businessId, business } = useLoadedBusiness();
  const initial = effectiveSettings(business.settings);
  const [offsets, setOffsets] = useState<ReminderOffset[]>([...initial.reminderOffsetsMin]);
  const [hold, setHold] = useState<DepositHold>(initial.depositHoldMin);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ShownError | null>(null);
  const [saved, setSaved] = useState(false);
  const tooMany = offsets.length > MAX_REMINDERS;

  async function save() {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await run({
        type: "business.setSettings",
        businessId,
        settings: { ...effectiveSettings(business.settings), reminderOffsetsMin: offsets, depositHoldMin: hold },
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
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 font-display text-base font-semibold text-ink-900">{t("reminders.offsets")}</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {[...REMINDER_OFFSET_CHOICES].reverse().map((offset) => (
            <div
              key={offset}
              className={cx(
                "rounded-xl border px-3.5 py-2.5 transition duration-200",
                offsets.includes(offset) ? "border-brand/40 bg-brand-50/60" : "border-ink-100 bg-white",
              )}
            >
              <Checkbox
                label={t(`reminders.choices.${String(offset) as `${ReminderOffset}`}`)}
                checked={offsets.includes(offset)}
                onChange={() => {
                  setOffsets((o) => toggleOffset(o, offset));
                  setSaved(false);
                }}
              />
            </div>
          ))}
        </div>
        <p className={tooMany ? "text-sm font-medium text-red-700" : "text-sm text-ink-500"}>
          {t(tooMany ? "reminders.tooMany" : "reminders.offsetsHint")}
        </p>
      </fieldset>
      <div className="flex flex-col border-t border-ink-100 pt-5">
        <SectionTitle hint={t("reminders.depositIntro")}>{t("reminders.depositTitle")}</SectionTitle>
        <div className="max-w-xs">
          <SelectField
            label={t("reminders.hold")}
            value={String(hold)}
            onChange={(e) => {
              setHold(Number(e.target.value) as DepositHold);
              setSaved(false);
            }}
          >
            {DEPOSIT_HOLD_CHOICES.map((m) => (
              <option key={m} value={m}>
                {t(`reminders.holdChoices.${String(m) as `${DepositHold}`}`)}
              </option>
            ))}
          </SelectField>
        </div>
      </div>
      {error && <Alert reference={error.ref}>{t(error.key)}</Alert>}
      <div className="flex items-center gap-3">
        <Button variant="primary" disabled={busy || tooMany} onClick={() => void save()}>
          {busy ? t("common.saving") : t("common.save")}
        </Button>
        {saved && <SavedNote>{t("common.saved")}</SavedNote>}
      </div>
    </div>
  );
}
