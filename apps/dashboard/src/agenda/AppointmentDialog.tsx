import { formatLocale } from "@rdvia/i18n";
import { APPOINTMENT_TRANSITIONS, type AppointmentStatus } from "@rdvia/shared";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { localized, useLoadedBusiness } from "../business/BusinessProvider";
import { CalendarIcon, ChatIcon, InfoIcon, StaffIcon, TagIcon } from "../components/icons";
import { Alert, Avatar, Badge, Button, Modal, cx } from "../components/ui";
import { currentLanguage } from "../i18n";
import { describeError, run, type ShownError } from "../lib/api";
import { formatLongDate, formatTime, localParts } from "../lib/time";
import type { Appointment } from "./AgendaPage";
import { PaymentDetails } from "./PaymentDetails";

const STATUS_TONE = {
  confirmed: "brand",
  pending_deposit: "warning",
  completed: "neutral",
  no_show: "danger",
  cancelled: "neutral",
} as const satisfies Record<AppointmentStatus, string>;

/** Details of one appointment and the status changes allowed from its current status. */
export function AppointmentDialog({ appointment: a, onClose }: { appointment: Appointment; onClose: () => void }) {
  const { t } = useTranslation();
  const { businessId, business, services, staff } = useLoadedBusiness();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ShownError | null>(null);
  /** Cancelling frees the slot for good, so it asks first. */
  const [confirmingCancel, setConfirmingCancel] = useState(false);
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

  const clientName = a.clientName ?? t("appointment.deletedClient");
  const rows: [ReactNode, string, string][] = [
    [
      <CalendarIcon key="i" className="size-4.5" />,
      t("appointment.time"),
      `${formatLongDate(localParts(a.startAt.toMillis(), zone).date, locale)}, ${formatTime(a.startAt.toMillis(), zone, locale)}–${formatTime(a.endAt.toMillis(), zone, locale)}`,
    ],
    [<TagIcon key="i" className="size-4.5" />, t("appointment.service"), service ? localized(service.name, lang) : "—"],
    [<InfoIcon key="i" className="size-4.5" />, t("appointment.reason"), t(`reasons.${a.reasonCategory}`)],
    [<StaffIcon key="i" className="size-4.5" />, t("appointment.staff"), member?.name ?? "—"],
    [<ChatIcon key="i" className="size-4.5" />, t("appointment.channel"), t(`channels.${a.channel}`)],
  ];

  return (
    <Modal title={t("appointment.detailsTitle")} onClose={onClose}>
      <div className="flex items-center gap-3">
        <Avatar name={clientName} size="lg" />
        <div className="min-w-0">
          <p className="truncate font-display text-lg font-semibold text-ink-900">{clientName}</p>
          <Badge tone={STATUS_TONE[a.status]} dot>
            {t(`status.${a.status}`)}
          </Badge>
        </div>
      </div>
      <dl className="mt-5 grid gap-3 text-sm sm:grid-cols-2">
        {rows.map(([icon, label, value], i) => (
          <div key={label} className={cx("flex items-start gap-3", i === 0 && "sm:col-span-2")}>
            <span
              aria-hidden
              className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-ink-50 text-ink-400"
            >
              {icon}
            </span>
            <div className="min-w-0">
              <dt className="text-xs text-ink-500">{label}</dt>
              <dd className="font-medium text-ink-900">{value}</dd>
            </div>
          </div>
        ))}
      </dl>
      <PaymentDetails appointment={a} locale={locale} />
      {error && (
        <div className="mt-4">
          <Alert reference={error.ref}>{t(error.key)}</Alert>
        </div>
      )}
      {confirmingCancel ? (
        <div
          role="group"
          aria-label={t("appointment.actions.cancelled")}
          className="mt-5 flex flex-col gap-3 rounded-xl border border-red-200 bg-red-50 p-4 motion-safe:animate-fade-up"
        >
          <p className="text-sm font-medium text-red-900">{t("confirm.cancelAppointment")}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="danger" disabled={busy} onClick={() => void setStatus("cancelled")}>
              {t("confirm.cancelYes")}
            </Button>
            <Button
              autoFocus
              disabled={busy}
              onClick={() => {
                setConfirmingCancel(false);
              }}
            >
              {t("confirm.cancelNo")}
            </Button>
          </div>
        </div>
      ) : (
        next.length > 0 && (
          <div className="mt-5 flex flex-wrap gap-2 border-t border-ink-100 pt-4">
            {next.map((status) => (
              <Button
                key={status}
                variant={status === "cancelled" || status === "no_show" ? "danger" : "primary"}
                disabled={busy}
                onClick={() => {
                  if (status === "cancelled") setConfirmingCancel(true);
                  else void setStatus(status);
                }}
              >
                {t(`appointment.actions.${status}`)}
              </Button>
            ))}
          </div>
        )
      )}
    </Modal>
  );
}
