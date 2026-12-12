import { formatLocale } from "@rdvia/i18n";
import {
  COLLECTIONS,
  INVOICE_LEAD_DAYS,
  PLAN_IDS,
  PLANS,
  type Entitlements,
  type InvoiceRecord,
  type PlanId,
} from "@rdvia/shared";
import { collection, orderBy, query, type Timestamp } from "firebase/firestore";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLoadedBusiness } from "../business/BusinessProvider";
import { Alert, Button, Card, cx, Spinner } from "../components/ui";
import { currentLanguage } from "../i18n";
import { describeError, run, type ShownError } from "../lib/api";
import { services as firebaseServices } from "../lib/firebase";
import { useLiveQuery } from "../lib/live";
import { formatMillimes } from "../lib/money";
import { businessEntitlements, formatDate } from "./logic";
import { useNow } from "./useNow";

const STATUS_STYLE: Record<Entitlements["status"], string> = {
  trialing: "bg-brand-soft text-brand-dark",
  active: "bg-emerald-100 text-emerald-900",
  past_due: "bg-amber-100 text-amber-900",
  suspended: "bg-red-100 text-red-900",
};

/**
 * Plan & billing (owners, ADR-0015): status of the trial or paid period, the plans, and the invoices. Payment happens
 * outside Rdvia; a Rdvia operator records it.
 */
export function BillingPage() {
  const { t } = useTranslation();
  const { businessId, business } = useLoadedBusiness();
  const locale = formatLocale(currentLanguage());
  const zone = business.timezone;
  const date = (ms: number) => formatDate(ms, zone, locale);
  const money = (m: number) => formatMillimes(m, locale);
  const now = useNow();
  const e = businessEntitlements(business.subscription, now);
  const sub = business.subscription;

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold">{t("billing.title")}</h1>
        <p className="text-sm text-slate-600">{t("billing.intro")}</p>
      </div>
      {!e || !sub ? (
        <Alert>{t("errors.domain.no_subscription")}</Alert>
      ) : (
        <>
          <Card>
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-lg font-semibold">{t(`billing.plans.${sub.plan}`)}</span>
              <span className={cx("rounded-full px-2.5 py-0.5 text-xs font-semibold", STATUS_STYLE[e.status])}>
                {t(`billing.status.${e.status}`)}
              </span>
            </div>
            <p className="mt-2 text-sm text-slate-700">
              {e.status === "trialing" && t("billing.trialEnds", { date: date(e.coveredUntil) })}
              {e.status === "active" && t("billing.paidThrough", { date: date(e.coveredUntil) })}
              {e.status === "past_due" && t("billing.graceEnds", { date: date(e.graceEndsAt) })}
              {e.status === "suspended" && t("billing.suspendedText")}
            </p>
          </Card>
          <Plans businessId={businessId} current={sub.plan} money={money} />
          <Card>
            <h2 className="mb-1 font-semibold">{t("billing.howToPayTitle")}</h2>
            <p className="text-sm text-slate-600">{t("billing.howToPay")}</p>
          </Card>
          <Invoices businessId={businessId} date={date} money={money} />
        </>
      )}
    </div>
  );
}

function Plans({ businessId, current, money }: { businessId: string; current: PlanId; money: (m: number) => string }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState<PlanId | null>(null);
  const [error, setError] = useState<ShownError | null>(null);
  const [done, setDone] = useState(false);

  async function choose(plan: PlanId) {
    if (!window.confirm(t("billing.chooseConfirm", { plan: t(`billing.plans.${plan}`) }))) return;
    setBusy(plan);
    setError(null);
    setDone(false);
    try {
      await run({ type: "billing.selectPlan", businessId, plan });
      setDone(true);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {error && <Alert reference={error.ref}>{t(error.key)}</Alert>}
      {done && (
        <p role="status" className="text-sm text-emerald-800">
          {t("billing.planChanged")}
        </p>
      )}
      <ul className="grid gap-3 sm:grid-cols-3">
        {PLAN_IDS.map((id) => {
          const plan = PLANS[id];
          const isCurrent = id === current;
          return (
            <li
              key={id}
              className={cx(
                "flex flex-col gap-3 rounded-xl border bg-white p-4",
                isCurrent ? "border-brand ring-1 ring-brand" : "border-slate-200",
              )}
            >
              <div>
                <h3 className="font-semibold">{t(`billing.plans.${id}`)}</h3>
                <p className="text-sm text-slate-700">{t("billing.perMonth", { price: money(plan.priceMillimes) })}</p>
              </div>
              <ul className="flex flex-1 flex-col gap-1 text-sm text-slate-700">
                <li>{t(plan.features.voice ? "billing.features.voice" : "billing.features.noVoice")}</li>
                <li>{t(plan.features.deposits ? "billing.features.deposits" : "billing.features.noDeposits")}</li>
                <li>{t("billing.features.members", { count: plan.limits.members })}</li>
                <li>{t("billing.features.conversations", { count: plan.limits.aiConversationsPerMonth })}</li>
              </ul>
              {isCurrent ? (
                <p className="text-sm font-semibold text-brand-dark">{t("billing.currentPlan")}</p>
              ) : (
                <Button disabled={busy !== null} onClick={() => void choose(id)}>
                  {busy === id ? t("common.saving") : t("billing.choose")}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const INVOICE_STATUS_STYLE: Record<InvoiceRecord<Timestamp>["status"], string> = {
  open: "bg-amber-100 text-amber-900",
  paid: "bg-emerald-100 text-emerald-900",
  void: "bg-slate-100 text-slate-700",
};

function Invoices({
  businessId,
  date,
  money,
}: {
  businessId: string;
  date: (ms: number) => string;
  money: (m: number) => string;
}) {
  const { t } = useTranslation();
  const { db } = firebaseServices();
  const q = useMemo(
    () => query(collection(db, COLLECTIONS.businesses, businessId, COLLECTIONS.invoices), orderBy("number", "desc")),
    [db, businessId],
  );
  const invoices = useLiveQuery<InvoiceRecord<Timestamp>>(q);

  return (
    <Card>
      <h2 className="mb-3 font-semibold">{t("billing.invoicesTitle")}</h2>
      {invoices.error && <Alert>{t("errors.generic")}</Alert>}
      {!invoices.data && !invoices.error && <Spinner />}
      {invoices.data?.length === 0 && (
        <p className="text-sm text-slate-600">{t("billing.noInvoices", { days: INVOICE_LEAD_DAYS })}</p>
      )}
      {invoices.data && invoices.data.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-start text-sm">
            <thead className="text-xs text-slate-500">
              <tr>
                <th className="py-2 pe-3 text-start font-medium">{t("billing.invoice.number")}</th>
                <th className="py-2 pe-3 text-start font-medium">{t("billing.invoice.period")}</th>
                <th className="py-2 pe-3 text-start font-medium">{t("billing.invoice.amount")}</th>
                <th className="py-2 text-start font-medium">{t("billing.invoice.status")}</th>
              </tr>
            </thead>
            <tbody>
              {invoices.data.map((inv) => (
                <tr key={inv.id} className="border-t border-slate-100">
                  <td className="py-2 pe-3 font-medium">#{inv.number}</td>
                  <td className="py-2 pe-3">
                    {date(inv.periodStart.toMillis())} – {date(inv.periodEnd.toMillis())}
                  </td>
                  <td className="py-2 pe-3">
                    {money(inv.amountMillimes)} · {t(`billing.plans.${inv.plan}`)}
                  </td>
                  <td className="py-2">
                    <span className={cx("rounded px-1.5 py-0.5 text-xs font-medium", INVOICE_STATUS_STYLE[inv.status])}>
                      {t(`billing.invoiceStatus.${inv.status}`)}
                    </span>
                    {inv.status === "open" && (
                      <span className="ms-2 text-xs text-slate-600">
                        {t("billing.invoice.due", { date: date(inv.dueAt.toMillis()) })}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
