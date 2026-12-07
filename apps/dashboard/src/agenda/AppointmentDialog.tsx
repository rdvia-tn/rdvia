import { formatLocale } from "@rdvia/i18n";
import { APPOINTMENT_TRANSITIONS, type AppointmentStatus } from "@rdvia/shared";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { localized, useLoadedBusiness } from "../business/BusinessProvider";
import { Alert, Button, Modal } from "../components/ui";
import { currentLanguage } from "../i18n";
import { describeError, run, type ShownError } from "../lib/api";
import { formatLongDate, formatTime, localParts } from "../lib/time";
import type { Appointment } from "./AgendaPage";
import { PaymentDetails } from "./PaymentDetails";

/** Details of one appointment and the status changes allowed from its current status. */
export function AppointmentDialog({ appointment: a, onClose }: { appointment: Appointment; onClose: () => void }) {
  const { t } = useTranslation();
  const { businessId, business, services, staff } = useLoadedBusiness();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ShownError | null>(null);
  const lang = currentLanguage();
  const locale = formatLocale(lang);
  const zone = business.timezone;
  const service = services.find((s) => s.id === a.serviceId);
  const member = staff.find((s) => s.id === a.staffId);
  // pending_deposit is set by the deposit flow, never chosen by hand.
  const next = APPOINTMENT_TRANSITIONS[a.status].filter(
    (s): s is Exclude<AppointmentStatus, "pending_deposit"> => s !== "pending_deposit",
  );

  async function setStatus(status: (typeof next)[number]) {
    setBusy(true);
    setError(null);
    try {
      await run({ type: "appointment.setStatus", businessId, appointmentId: a.id, status });
      onClose();
    } catch (err) {
      setError(describeError(err));
      setBusy(false);
    }
  }

  const rows: [string, string][] = [
    [t("appointment.client"), a.clientName ?? t("appointment.deletedClient")],
    [
      t("appointment.time"),
      `${formatLongDate(localParts(a.startAt.toMillis(), zone).date, locale)}, ${formatTime(a.startAt.toMillis(), zone, locale)}–${formatTime(a.endAt.toMillis(), zone, locale)}`,
    ],
    [t("appointment.service"), service ? localized(service.name, lang) : "—"],
    [t("appointment.staff"), member?.name ?? "—"],
    [t("appointment.reason"), t(`reasons.${a.reasonCategory}`)],
    [t("appointment.status"), t(`status.${a.status}`)],
    [t("appointment.channel"), t(`channels.${a.channel}`)],
  ];

  return (
    <Modal title={t("appointment.detailsTitle")} onClose={onClose}>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-slate-600">{label}</dt>
            <dd className="font-medium">{value}</dd>
          </div>
        ))}
      </dl>
      <PaymentDetails appointment={a} locale={locale} />
      {error && (
        <div className="mt-4">
          <Alert reference={error.ref}>{t(error.key)}</Alert>
        </div>
      )}
      {next.length > 0 && (
        <div className="mt-5 flex flex-wrap gap-2 border-t border-slate-200 pt-4">
          {next.map((status) => (
            <Button
              key={status}
              variant={status === "cancelled" || status === "no_show" ? "danger" : "primary"}
              disabled={busy}
              onClick={() => void setStatus(status)}
            >
              {t(`appointment.actions.${status}`)}
            </Button>
          ))}
        </div>
      )}
    </Modal>
  );
}
