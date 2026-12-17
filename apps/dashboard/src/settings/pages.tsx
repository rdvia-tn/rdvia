import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { BellIcon, CalendarIcon, ClockIcon, PhoneIcon, StaffIcon, TagIcon } from "../components/icons";
import { Card, CardHeader, PageHeader } from "../components/ui";
import { CallsForm } from "./CallsForm";
import { ExceptionsEditor } from "./ExceptionsEditor";
import { HoursForm } from "./HoursForm";
import { RemindersForm } from "./RemindersForm";
import { ServicesEditor } from "./ServicesEditor";
import { StaffEditor } from "./StaffEditor";

/** A settings page: its title with an icon, one line of help, then its cards. */
function Page({
  icon,
  title,
  intro,
  children,
}: {
  icon: ReactNode;
  title: string;
  intro?: string;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5">
      <PageHeader icon={icon} title={title} description={intro} />
      {children}
    </div>
  );
}

export function ServicesPage() {
  const { t } = useTranslation();
  return (
    <Page icon={<TagIcon className="size-5" />} title={t("services.title")} intro={t("services.intro")}>
      <Card>
        <ServicesEditor />
      </Card>
    </Page>
  );
}

export function StaffPage() {
  const { t } = useTranslation();
  return (
    <Page icon={<StaffIcon className="size-5" />} title={t("staff.title")} intro={t("staff.intro")}>
      <Card>
        <StaffEditor />
      </Card>
    </Page>
  );
}

export function HoursPage() {
  const { t } = useTranslation();
  return (
    <Page icon={<ClockIcon className="size-5" />} title={t("hours.title")} intro={t("hours.intro")}>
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
    <Page icon={<BellIcon className="size-5" />} title={t("reminders.title")} intro={t("reminders.intro")}>
      <Card>
        <RemindersForm />
      </Card>
    </Page>
  );
}

export function CallsPage() {
  const { t } = useTranslation();
  return (
    <Page icon={<PhoneIcon className="size-5" />} title={t("calls.title")} intro={t("calls.intro")}>
      <Card>
        <CallsForm />
      </Card>
    </Page>
  );
}
