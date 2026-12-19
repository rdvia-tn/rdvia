import { useTranslation } from "react-i18next";
import { useAuth } from "../auth/AuthProvider";
import { rememberBusiness, useBusiness } from "../business/BusinessProvider";
import { BusinessProfileForm } from "../business/BusinessProfileForm";
import { currentLanguage } from "../i18n";
import { run } from "../lib/api";

/** Create the business (first step of onboarding) or update its profile when going back to this step. */
export function ProfileForm({ onSaved }: { onSaved: () => void }) {
  const { t } = useTranslation();
  const { refreshRoles } = useAuth();
  const { businessId, business } = useBusiness();
  return (
    <BusinessProfileForm
      initial={{
        name: business?.name ?? "",
        type: business?.type ?? "dentist",
        defaultLanguage: business?.defaultLanguage ?? currentLanguage(),
        phone: business?.phone ?? null,
      }}
      submitLabel={businessId ? t("common.save") : t("common.next")}
      onSubmit={async (profile) => {
        if (businessId) {
          await run({ type: "business.update", businessId, profile });
          onSaved();
          return;
        }
        const created = await run({ type: "business.create", profile });
        rememberBusiness(created.businessId);
        onSaved(); // before the token refresh, which re-renders the app around the new business
        await refreshRoles(); // the new owner role is in the token's custom claims
      }}
    />
  );
}
