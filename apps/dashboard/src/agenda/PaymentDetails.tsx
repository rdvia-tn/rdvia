import { COLLECTIONS, type ClientRecord, type PaymentRecord } from "@rdvia/shared";
import { collection, doc, query, where, type Timestamp } from "firebase/firestore";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLoadedBusiness } from "../business/BusinessProvider";
import { Alert, Button } from "../components/ui";
import { describeError, run, type ShownError } from "../lib/api";
import { services as firebaseServices } from "../lib/firebase";
import { useLiveDoc, useLiveQuery } from "../lib/live";
import { formatMillimes } from "../lib/money";
import { formatTime } from "../lib/time";
import type { Appointment } from "./AgendaPage";

type Payment = PaymentRecord<Timestamp>;

/** One line about the deposit of an appointment, or null when it has none. */
export function depositLine(
  a: Pick<Appointment, "deposit">,
  format: { money: (m: number) => string; time: (ms: number) => string },
): { key: "appointment.depositPaid" | "appointment.depositAwaiting"; amount: string; time?: string } | null {
  if (!a.deposit) return null;
  const amount = format.money(a.deposit.amountMillimes);
  if (a.deposit.paidAt) return { key: "appointment.depositPaid", amount };
  return { key: "appointment.depositAwaiting", amount, time: format.time(a.deposit.holdUntil.toMillis()) };
}

/** Deposit, online payments and the client's attendance history, inside the appointment dialog. */
export function PaymentDetails({ appointment: a, locale }: { appointment: Appointment; locale: string }) {
  const { t } = useTranslation();
  const { businessId, business, role } = useLoadedBusiness();
  const { db } = firebaseServices();
  const base = useMemo(() => doc(db, COLLECTIONS.businesses, businessId), [db, businessId]);
  const paymentsQuery = useMemo(
    () => (a.deposit ? query(collection(base, COLLECTIONS.payments), where("appointmentId", "==", a.id)) : null),
    [base, a.id, a.deposit],
  );
  const clientRef = useMemo(
    () => (a.clientId === "deleted" ? null : doc(base, COLLECTIONS.clients, a.clientId)),
    [base, a.clientId],
  );
  const payments = useLiveQuery<Payment>(paymentsQuery).data ?? [];
  const client = useLiveDoc<ClientRecord<Timestamp>>(clientRef).data;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ShownError | null>(null);

  const money = (m: number) => formatMillimes(m, locale);
  const deposit = depositLine(a, { money, time: (ms) => formatTime(ms, business.timezone, locale) });
  // The server creates each counter the first time it counts, so one of the two can be missing.
  const stats: Partial<NonNullable<ClientRecord<Timestamp>["stats"]>> | undefined = client?.stats;

  async function markRefunded(paymentId: string) {
    setBusy(true);
    setError(null);
    try {
      await run({ type: "payment.markRefunded", businessId, paymentId });
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  if (!deposit && !stats) return null;
  return (
    <div className="mt-5 flex flex-col gap-3 rounded-xl bg-ink-50 p-4 text-sm">
      {deposit && (
        <p>
          <span className="text-ink-500">{t("appointment.deposit")}: </span>
          <span className="font-medium">{t(deposit.key, { amount: deposit.amount, time: deposit.time ?? "" })}</span>
        </p>
      )}
      {payments.length > 0 && (
        <ul className="flex flex-col gap-2" aria-label={t("appointment.payment")}>
          {payments.map((p) => (
            <li key={p.id} className="rounded-lg border border-ink-100 bg-surface p-3">
              <p>
                <span className="font-medium">{t(`payments.status.${p.status}`)}</span>
                <span className="text-ink-500"> · {money(p.amountMillimes)}</span>
              </p>
              {p.status === "pending" && (
                <a
                  className="font-medium break-all text-brand underline underline-offset-2 hover:text-brand-dark"
                  href={p.link}
                  target="_blank"
                  rel="noreferrer noopener"
                >
                  {t("appointment.paymentLink")}
                </a>
              )}
              {p.status === "paid_late" && (
                <div className="mt-2 flex flex-col gap-2">
                  <p className="text-ink-600">{t("appointment.paidLateHint")}</p>
                  {role === "owner" && (
                    <div>
                      <Button disabled={busy} onClick={() => void markRefunded(p.id)}>
                        {t("appointment.markRefunded")}
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {stats && (
        <p>
          <span className="text-ink-500">{t("appointment.attendance")}: </span>
          <span className="font-medium">
            {t("appointment.attendanceSummary", { completed: stats.completed ?? 0, noShows: stats.noShows ?? 0 })}
          </span>
        </p>
      )}
      {error && <Alert reference={error.ref}>{t(error.key)}</Alert>}
    </div>
  );
}
