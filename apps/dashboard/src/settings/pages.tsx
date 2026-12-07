import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Card } from "../components/ui";
import { CallsForm } from "./CallsForm";
import { ExceptionsEditor } from "./ExceptionsEditor";
import { HoursForm } from "./HoursForm";
import { RemindersForm } from "./RemindersForm";
import { ServicesEditor } from "./ServicesEditor";
import { StaffEditor } from "./StaffEditor";

function Page({ title, intro, children }: { title: string; intro?: string; children: ReactNode }) {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <h1 className="text-2xl font-semibold">{title}</h1>
      {intro && <p className="text-sm text-slate-600">{intro}</p>}
      <Card>{children}</Card>
    </div>
  );
}

export function ServicesPage() {
  const { t } = useTranslation();
  return (
    <Page title={t("services.title")}>
      <ServicesEditor />
    </Page>
  );
}

export function StaffPage() {
  const { t } = useTranslation();
  return (
    <Page title={t("staff.title")}>
      <StaffEditor />
    </Page>
  );
}

export function HoursPage() {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-8">
      <Page title={t("hours.title")} intro={t("hours.intro")}>
        <HoursForm />
      </Page>
      <Page title={t("exceptions.title")} intro={t("exceptions.intro")}>
        <ExceptionsEditor />
      </Page>
    </div>
  );
}

export function RemindersPage() {
  const { t } = useTranslation();
  return (
    <Page title={t("reminders.title")} intro={t("reminders.intro")}>
      <RemindersForm />
    </Page>
  );
}

export function CallsPage() {
  const { t } = useTranslation();
  return (
    <Page title={t("calls.title")} intro={t("calls.intro")}>
      <CallsForm />
    </Page>
  );
}
