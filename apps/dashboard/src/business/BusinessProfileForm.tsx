import {
  BUSINESS_TYPES,
  LANGUAGES,
  businessProfileSchema,
  normalizePhone,
  type BusinessProfile,
  type BusinessType,
  type Language,
} from "@rdvia/shared";
import { useState, type ReactNode, type SyntheticEvent } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Button, SelectField, TextField } from "../components/ui";
import { describeError, type ShownError } from "../lib/api";

export interface ProfileValues {
  name: string;
  type: BusinessType;
  defaultLanguage: Language;
  phone: string | null;
}

/**
 * A business's details: name, type, main language with clients and phone. Used to create the business (onboarding),
 * by its owner on the Business page, and by a super admin from the businesses list. `onSubmit` sends the checked
 * profile; a failure is shown under the form. `footer` sits next to the button (a "Saved" note, a Cancel button).
 */
export function BusinessProfileForm({
  initial,
  submitLabel,
  onSubmit,
  onChange,
  footer,
}: {
  initial: ProfileValues;
  submitLabel: string;
  onSubmit: (profile: BusinessProfile) => Promise<void>;
  /** Called on every edit, e.g. to hide a "Saved" note. */
  onChange?: () => void;
  footer?: ReactNode;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(initial.name);
  const [type, setType] = useState<BusinessType>(initial.type);
  const [language, setLanguage] = useState<Language>(initial.defaultLanguage);
  const [phone, setPhone] = useState(initial.phone ?? "");
  const [invalid, setInvalid] = useState<Set<string>>(new Set());
  const [error, setError] = useState<ShownError | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    const normalized = phone.trim() ? (normalizePhone(phone) ?? phone.trim()) : undefined;
    const parsed = businessProfileSchema.safeParse({
      name,
      type,
      defaultLanguage: language,
      ...(normalized ? { phone: normalized } : {}),
    });
    if (!parsed.success) {
      setInvalid(new Set(parsed.error.issues.map((i) => String(i.path[0]))));
      return;
    }
    setInvalid(new Set());
    setBusy(true);
    setError(null);
    try {
      await onSubmit(parsed.data);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  const edited = () => {
    setError(null);
    onChange?.();
  };
  const fieldError = (field: string) => (invalid.has(field) ? t("common.invalidField") : null);
  return (
    <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => void submit(e)} noValidate>
      <div className="sm:col-span-2">
        <TextField
          label={t("business.name")}
          autoComplete="organization"
          error={fieldError("name")}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            edited();
          }}
        />
      </div>
      <SelectField
        label={t("business.type")}
        value={type}
        onChange={(e) => {
          setType(e.target.value as BusinessType);
          edited();
        }}
      >
        {BUSINESS_TYPES.map((value) => (
          <option key={value} value={value}>
            {t(`business.types.${value}`)}
          </option>
        ))}
      </SelectField>
      <SelectField
        label={t("business.defaultLanguage")}
        value={language}
        onChange={(e) => {
          setLanguage(e.target.value as Language);
          edited();
        }}
      >
        {LANGUAGES.map((value) => (
          <option key={value} value={value} lang={value}>
            {t(`languages.${value}`)}
          </option>
        ))}
      </SelectField>
      <div className="sm:col-span-2">
        <TextField
          label={`${t("business.phone")} (${t("common.optional")})`}
          hint={t("business.phoneHint")}
          type="tel"
          autoComplete="tel"
          dir="ltr"
          error={fieldError("phone")}
          value={phone}
          onChange={(e) => {
            setPhone(e.target.value);
            edited();
          }}
        />
      </div>
      {error && (
        <div className="sm:col-span-2">
          <Alert reference={error.ref}>{t(error.key)}</Alert>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <Button type="submit" variant="primary" disabled={busy}>
          {busy ? t("common.saving") : submitLabel}
        </Button>
        {footer}
      </div>
    </form>
  );
}
