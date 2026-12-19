import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useLoadedBusiness } from "../business/BusinessProvider";
import { BusinessProfileForm } from "../business/BusinessProfileForm";
import { CalendarIcon } from "../components/icons";
import { Card, CardHeader, PageHeader, SavedNote } from "../components/ui";
import { run } from "../lib/api";
import { CallsForm } from "./CallsForm";
import { ExceptionsEditor } from "./ExceptionsEditor";
import { HoursForm } from "./HoursForm";
import { RemindersForm } from "./RemindersForm";
import { ServicesEditor } from "./ServicesEditor";
import { StaffEditor } from "./StaffEditor";

/** A settings page: its title, one line of help, then its cards. */
function Page({ title, intro, children }: { title: string; intro?: string; children: ReactNode }) {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5">
      <PageHeader title={title} description={intro} />
      {children}
    </div>
  );
}

/** The business's details (name, type, main language, phone), changed by its owner, or a super admin in it. */
export function BusinessPage() {
  const { t } = useTranslation();
  const { businessId, business } = useLoadedBusiness();
  const [saved, setSaved] = useState(false);
  return (
    <Page title={t("businessPage.title")} intro={t("businessPage.intro")}>
      <Card>
        <BusinessProfileForm
          key={businessId}
          initial={{
            name: business.name,
            type: business.type,
            defaultLanguage: business.defaultLanguage,
            phone: business.phone,
          }}
          submitLabel={t("common.save")}
          onSubmit={async (profile) => {
            setSaved(false);
            await run({ type: "business.update", businessId, profile });
            setSaved(true);
          }}
          onChange={() => {
            setSaved(false);
          }}
          footer={saved && <SavedNote>{t("common.saved")}</SavedNote>}
        />
      </Card>
    </Page>
  );
}

export function ServicesPage() {
  const { t } = useTranslation();
  return (
    <Page title={t("services.title")} intro={t("services.intro")}>
      <Card>
        <ServicesEditor />
      </Card>
    </Page>
  );
}

export function StaffPage() {
  const { t } = useTranslation();
  return (
    <Page title={t("staff.title")} intro={t("staff.intro")}>
      <Card>
        <StaffEditor />
      </Card>
    </Page>
  );
}

export function HoursPage() {
  const { t } = useTranslation();
  return (
    <Page title={t("hours.title")} intro={t("hours.intro")}>
      <Card>
        <HoursForm />
      </Card>
      <Card>
        <CardHeader
          icon={<CalendarIcon className="size-4.5" />}
          title={t("exceptions.title")}
          hint={t("exceptions.intro")}
        />
        <ExceptionsEditor />
      </Card>
    </Page>
  );
}

export function RemindersPage() {
  const { t } = useTranslation();
  return (
    <Page title={t("reminders.title")} intro={t("reminders.intro")}>
      <Card>
        <RemindersForm />
      </Card>
    </Page>
  );
}

export function CallsPage() {
  const { t } = useTranslation();
  return (
    <Page title={t("calls.title")} intro={t("calls.intro")}>
      <Card>
        <CallsForm />
      </Card>
    </Page>
  );
}
