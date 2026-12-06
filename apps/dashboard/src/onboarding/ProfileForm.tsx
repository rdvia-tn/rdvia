import {
  BUSINESS_TYPES,
  LANGUAGES,
  businessProfileSchema,
  normalizePhone,
  type BusinessType,
  type Language,
} from "@rdvia/shared";
import { useState, type SyntheticEvent } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../auth/AuthProvider";
import { rememberBusiness, useBusiness } from "../business/BusinessProvider";
import { Alert, Button, SelectField, TextField } from "../components/ui";
import { currentLanguage } from "../i18n";
import { describeError, run, type ShownError } from "../lib/api";

/** Create the business (first step of onboarding) or update its profile. */
export function ProfileForm({ onSaved }: { onSaved: () => void }) {
  const { t } = useTranslation();
  const { refreshRoles } = useAuth();
  const { businessId, business } = useBusiness();
  const [name, setName] = useState(business?.name ?? "");
  const [type, setType] = useState<BusinessType>(business?.type ?? "dentist");
  const [language, setLanguage] = useState<Language>(business?.defaultLanguage ?? currentLanguage());
  const [phone, setPhone] = useState(business?.phone ?? "");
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
      if (businessId) {
        await run({ type: "business.update", businessId, profile: parsed.data });
      } else {
        const created = await run({ type: "business.create", profile: parsed.data });
        rememberBusiness(created.businessId);
        onSaved(); // before the token refresh, which re-renders the app around the new business
        await refreshRoles(); // the new owner role is in the token's custom claims
        return;
      }
      onSaved();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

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
          }}
        />
      </div>
      <SelectField
        label={t("business.type")}
        value={type}
        onChange={(e) => {
          setType(e.target.value as BusinessType);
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
          }}
        />
      </div>
      {error && (
        <div className="sm:col-span-2">
          <Alert reference={error.ref}>{t(error.key)}</Alert>
        </div>
      )}
      <div className="sm:col-span-2">
        <Button type="submit" variant="primary" disabled={busy}>
          {busy ? t("common.saving") : businessId ? t("common.save") : t("common.next")}
        </Button>
      </div>
    </form>
  );
}
