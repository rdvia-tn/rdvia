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
import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router";
import { useLoadedBusiness } from "../business/BusinessProvider";
import { Alert, Button, Card, cx, Modal } from "../components/ui";
import { currentLanguage } from "../i18n";
import { describeError, run, type ShownError } from "../lib/api";
import { services as firebaseServices } from "../lib/firebase";
import { useLiveQuery, type Doc, type Live } from "../lib/live";
import { formatMillimes } from "../lib/money";
import { AlertIcon, BankIcon, CardIcon, CheckIcon, LockIcon, ReceiptIcon, SparkIcon, XIcon } from "./icons";
import { businessEntitlements, formatDate, periodProgress } from "./logic";
import { useNow } from "./useNow";

type Invoice = Doc<InvoiceRecord<Timestamp>>;
interface Format {
  date: (ms: number) => string;
  money: (m: number) => string;
}

const STATUS_STYLE: Record<Entitlements["status"], { badge: string; dot: string; bar: string }> = {
  trialing: { badge: "bg-white/15 text-white ring-white/30", dot: "bg-sky-300", bar: "bg-sky-300" },
  active: { badge: "bg-white/15 text-white ring-white/30", dot: "bg-emerald-300", bar: "bg-emerald-300" },
  past_due: { badge: "bg-amber-300/20 text-amber-50 ring-amber-200/50", dot: "bg-amber-300", bar: "bg-amber-300" },
  suspended: { badge: "bg-red-400/25 text-red-50 ring-red-200/50", dot: "bg-red-300", bar: "bg-red-300" },
};

/** Highlighted in the plan list (a presentation choice: new businesses still start on DEFAULT_PLAN). */
const POPULAR: PlanId = "pro";

/** Delay index for the `stagger` class (see app.css). */
const stagger = (i: number): CSSProperties => ({ "--stagger": i }) as CSSProperties;

/**
 * Plan & billing (owners, ADR-0015): status of the trial or paid period, the amount due with online payment through
 * the gateway, the plans, the ways to pay and the invoices. An invoice is marked paid by the server only: from the
 * gateway's verified status, or by a Rdvia operator for money received outside Rdvia.
 */
export function BillingPage() {
  const { t } = useTranslation();
  const { businessId, business } = useLoadedBusiness();
  const locale = formatLocale(currentLanguage());
  const fmt: Format = {
    date: (ms) => formatDate(ms, business.timezone, locale),
    money: (m) => formatMillimes(m, locale),
  };
  const now = useNow();
  const e = businessEntitlements(business.subscription, now);
  const sub = business.subscription;

  const { db } = firebaseServices();
  const q = useMemo(
    () => query(collection(db, COLLECTIONS.businesses, businessId, COLLECTIONS.invoices), orderBy("number", "desc")),
    [db, businessId],
  );
  const invoices = useLiveQuery<InvoiceRecord<Timestamp>>(q);
  const open = invoices.data?.find((i) => i.status === "open") ?? null;
  const lastPaid = invoices.data?.find((i) => i.status === "paid") ?? null;
  const pay = usePayOnline(businessId);

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-8">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{t("billing.title")}</h1>
        <p className="mt-1 text-sm text-slate-600">{t("billing.intro")}</p>
      </header>
      <PaymentResult />
      {!e || !sub ? (
        <Alert>{t("errors.domain.no_subscription")}</Alert>
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-5">
            <StatusCard
              e={e}
              plan={sub.plan}
              // The current window starts at the business's creation (trial) or at the last paid period's start.
              startedAt={
                e.status === "active" && lastPaid ? lastPaid.periodStart.toMillis() : business.createdAt.toMillis()
              }
              now={now}
              fmt={fmt}
              className={open ? "lg:col-span-3" : "lg:col-span-5"}
            />
            {open && <AmountDue invoice={open} urgent={e.status !== "trialing"} pay={pay} fmt={fmt} />}
          </div>
          <Plans businessId={businessId} current={sub.plan} hasOpenInvoice={open !== null} fmt={fmt} />
          <WaysToPay />
          <Invoices invoices={invoices} pay={pay} fmt={fmt} />
        </>
      )}
    </div>
  );
}

/** Starts an online payment and sends the owner to the gateway's checkout page. */
function usePayOnline(businessId: string) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<ShownError | null>(null);
  async function start(invoiceId: string) {
    setBusy(invoiceId);
    setError(null);
    try {
      const { link } = await run({ type: "billing.payOnline", businessId, invoiceId });
      window.location.assign(link);
    } catch (err) {
      setError(describeError(err));
      setBusy(null);
    }
  }
  return {
    busy,
    error,
    start: (invoiceId: string) => {
      void start(invoiceId);
    },
  };
}
type Pay = ReturnType<typeof usePayOnline>;

/** Notice after the gateway sends the owner back (`?payment=success|failed`, see `billingReturnUrls`). */
function PaymentResult() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const result = params.get("payment");
  if (result !== "success" && result !== "failed") return null;
  const ok = result === "success";
  return (
    <div
      role="status"
      className={cx(
        "flex items-start gap-3 rounded-2xl border p-4 motion-safe:animate-pop",
        ok ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-amber-200 bg-amber-50 text-amber-900",
      )}
    >
      <span
        className={cx(
          "grid size-8 shrink-0 place-items-center rounded-full text-white",
          ok ? "bg-emerald-600" : "bg-amber-500",
        )}
      >
        {ok ? <CheckIcon className="size-4" /> : <AlertIcon className="size-4" />}
      </span>
      <div className="flex-1">
        <p className="font-semibold">{t(ok ? "billing.result.successTitle" : "billing.result.failedTitle")}</p>
        <p className="text-sm">{t(ok ? "billing.result.successBody" : "billing.result.failedBody")}</p>
      </div>
      <Button
        variant="ghost"
        onClick={() => {
          setParams({}, { replace: true });
        }}
      >
        {t("billing.result.dismiss")}
      </Button>
    </div>
  );
}

function StatusCard({
  e,
  plan,
  startedAt,
  now,
  fmt,
  className,
}: {
  e: Entitlements;
  plan: PlanId;
  startedAt: number;
  now: number;
  fmt: Format;
  className: string;
}) {
  const { t } = useTranslation();
  const style = STATUS_STYLE[e.status];
  const progress = periodProgress(e, startedAt, now);
  const urgent = e.status === "past_due" || e.status === "suspended";
  return (
    <section
      className={cx(
        "relative flex flex-col justify-between gap-6 overflow-hidden rounded-2xl p-6 text-white shadow-lg motion-safe:animate-fade-up",
        urgent
          ? "bg-linear-to-br from-slate-800 via-slate-800 to-red-900"
          : "bg-linear-to-br from-brand-dark via-brand to-teal-500",
        className,
      )}
    >
      {/* Soft light in the corner; decorative. */}
      <div
        aria-hidden
        className="pointer-events-none absolute -end-16 -top-16 size-56 rounded-full bg-white/10 blur-2xl"
      />
      <div className="relative flex flex-wrap items-start justify-between gap-6">
        <div className="min-w-0">
          <p className="text-xs font-medium tracking-wide text-white/70 uppercase">{t("billing.currentPlan")}</p>
          <div className="mt-1 flex flex-wrap items-center gap-3">
            <h2 className="text-3xl font-bold tracking-tight">{t(`billing.plans.${plan}`)}</h2>
            <span
              className={cx(
                "inline-flex items-center gap-2 rounded-full px-2.5 py-1 text-xs font-semibold ring-1",
                style.badge,
              )}
            >
              <span className="relative flex size-2">
                {urgent && (
                  <span
                    className={cx(
                      "absolute inline-flex size-full rounded-full opacity-75 motion-safe:animate-ping",
                      style.dot,
                    )}
                  />
                )}
                <span className={cx("relative inline-flex size-2 rounded-full", style.dot)} />
              </span>
              {t(`billing.status.${e.status}`)}
            </span>
          </div>
          <p className="mt-3 max-w-prose text-sm text-white/85">
            {e.status === "trialing" && t("billing.trialEnds", { date: fmt.date(e.coveredUntil) })}
            {e.status === "active" && t("billing.paidThrough", { date: fmt.date(e.coveredUntil) })}
            {e.status === "past_due" && t("billing.graceEnds", { date: fmt.date(e.graceEndsAt) })}
            {e.status === "suspended" && t("billing.suspendedText")}
          </p>
        </div>
        {progress && (
          <div className="text-end">
            <p className="text-4xl font-bold tabular-nums">{progress.daysLeft}</p>
            <p className="text-xs text-white/70">{t("billing.daysLeft")}</p>
          </div>
        )}
      </div>
      {progress && (
        <div
          className="relative h-2 overflow-hidden rounded-full bg-white/20"
          role="progressbar"
          aria-label={t("billing.periodProgress")}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress.used * 100)}
        >
          <div
            className={cx("h-full origin-left rounded-full motion-safe:animate-grow-x rtl:origin-right", style.bar)}
            style={{ width: `${String(Math.max(progress.used * 100, 2))}%` }}
          />
        </div>
      )}
    </section>
  );
}

function AmountDue({ invoice, urgent, pay, fmt }: { invoice: Invoice; urgent: boolean; pay: Pay; fmt: Format }) {
  const { t } = useTranslation();
  const amount = fmt.money(invoice.amountMillimes);
  return (
    <section
      style={stagger(1)}
      className={cx(
        "stagger flex flex-col gap-4 rounded-2xl border bg-white p-6 shadow-sm motion-safe:animate-fade-up lg:col-span-2",
        urgent ? "border-amber-300 ring-4 ring-amber-100" : "border-slate-200",
      )}
    >
      <div>
        <p className="text-xs font-medium tracking-wide text-slate-500 uppercase">{t("billing.due.title")}</p>
        <p className="mt-1 text-3xl font-bold tracking-tight tabular-nums">{amount}</p>
        <p className="mt-1 text-sm text-slate-600">
          {t("billing.due.invoice", { number: invoice.number, plan: t(`billing.plans.${invoice.plan}`) })}
        </p>
        <p className={cx("text-sm font-medium", urgent ? "text-amber-800" : "text-slate-700")}>
          {t("billing.due.dueOn", { date: fmt.date(invoice.dueAt.toMillis()) })}
        </p>
      </div>
      {pay.error && <Alert reference={pay.error.ref}>{t(pay.error.key)}</Alert>}
      <Button
        variant="primary"
        className="py-3 text-base shadow-sm"
        disabled={pay.busy !== null}
        onClick={() => {
          pay.start(invoice.id);
        }}
      >
        {pay.busy === invoice.id ? (
          <>
            <span className="size-4 animate-spin rounded-full border-2 border-white/40 border-t-white" aria-hidden />
            {t("billing.due.opening")}
          </>
        ) : (
          <>
            <LockIcon className="size-4" />
            {t("billing.due.payOnline", { amount })}
          </>
        )}
      </Button>
      <p className="text-xs text-slate-500">{t("billing.due.secure")}</p>
      <p className="text-xs text-slate-500">{t("billing.due.otherWays")}</p>
    </section>
  );
}

function Plans({
  businessId,
  current,
  hasOpenInvoice,
  fmt,
}: {
  businessId: string;
  current: PlanId;
  hasOpenInvoice: boolean;
  fmt: Format;
}) {
  const { t } = useTranslation();
  const [asking, setAsking] = useState<PlanId | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ShownError | null>(null);
  const [changed, setChanged] = useState<PlanId | null>(null);
  const name = (id: PlanId) => t(`billing.plans.${id}`);

  async function confirm(plan: PlanId) {
    setBusy(true);
    setError(null);
    setChanged(null);
    try {
      await run({ type: "billing.selectPlan", businessId, plan });
      setChanged(plan);
      setAsking(null);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="flex flex-col gap-4">
      <div>
        <h2 className="text-lg font-semibold">{t("billing.plansTitle")}</h2>
        <p className="text-sm text-slate-600">{t("billing.plansIntro")}</p>
      </div>
      {changed && (
        <p
          role="status"
          className="flex items-center gap-2 text-sm font-medium text-emerald-800 motion-safe:animate-fade-in"
        >
          <CheckIcon className="size-4" />
          {t("billing.planChanged", { plan: name(changed) })}
        </p>
      )}
      <ul className="grid gap-4 pt-2 md:grid-cols-3">
        {PLAN_IDS.map((id, i) => {
          const plan = PLANS[id];
          const isCurrent = id === current;
          const popular = id === POPULAR;
          return (
            <li
              key={id}
              style={stagger(i)}
              className={cx(
                "stagger relative flex flex-col gap-4 rounded-2xl border bg-white p-5 transition duration-200 motion-safe:animate-fade-up",
                "hover:shadow-lg motion-safe:hover:-translate-y-1",
                isCurrent ? "border-brand shadow-md ring-2 ring-brand/30" : "border-slate-200 shadow-sm",
              )}
            >
              {popular && (
                <span className="absolute start-5 -top-3 inline-flex items-center gap-1 rounded-full bg-brand px-2.5 py-0.5 text-xs font-semibold text-white shadow">
                  <SparkIcon className="size-3.5" />
                  {t("billing.popular")}
                </span>
              )}
              <div>
                <h3 className="text-base font-semibold">{name(id)}</h3>
                <p className="mt-2 text-2xl font-bold tracking-tight tabular-nums">
                  {t("billing.perMonth", { price: fmt.money(plan.priceMillimes) })}
                </p>
              </div>
              <ul className="flex flex-1 flex-col gap-2 text-sm">
                <Feature on={plan.features.voice}>
                  {t(plan.features.voice ? "billing.features.voice" : "billing.features.noVoice")}
                </Feature>
                <Feature on={plan.features.deposits}>
                  {t(plan.features.deposits ? "billing.features.deposits" : "billing.features.noDeposits")}
                </Feature>
                <Feature on>{t("billing.features.members", { count: plan.limits.members })}</Feature>
                <Feature on>
                  {t("billing.features.conversations", { count: plan.limits.aiConversationsPerMonth })}
                </Feature>
              </ul>
              {isCurrent ? (
                <p className="flex items-center justify-center gap-2 rounded-lg bg-brand-soft py-2 text-sm font-semibold text-brand-dark">
                  <CheckIcon className="size-4" />
                  {t("billing.currentPlan")}
                </p>
              ) : (
                <Button
                  variant={popular ? "primary" : "secondary"}
                  onClick={() => {
                    setError(null);
                    setAsking(id);
                  }}
                >
                  {t("billing.choose", { plan: name(id) })}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {asking && (
        <Modal
          title={t("billing.switchTitle", { plan: name(asking) })}
          onClose={() => {
            if (!busy) setAsking(null);
          }}
        >
          <div className="flex flex-col gap-4">
            <p className="text-sm text-slate-700">
              {t("billing.switchBody", { price: fmt.money(PLANS[asking].priceMillimes) })}
            </p>
            {hasOpenInvoice && <p className="text-sm text-slate-700">{t("billing.switchOpenInvoice")}</p>}
            {error && <Alert reference={error.ref}>{t(error.key)}</Alert>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                disabled={busy}
                onClick={() => {
                  setAsking(null);
                }}
              >
                {t("billing.switchCancel", { plan: name(current) })}
              </Button>
              <Button variant="primary" disabled={busy} onClick={() => void confirm(asking)}>
                {busy ? t("common.saving") : t("billing.switchConfirm", { plan: name(asking) })}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </section>
  );
}

function Feature({ on, children }: { on: boolean; children: ReactNode }) {
  return (
    <li className={cx("flex items-start gap-2", on ? "text-slate-700" : "text-slate-400")}>
      <span
        className={cx(
          "mt-0.5 grid size-4 shrink-0 place-items-center rounded-full",
          on ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-400",
        )}
      >
        {on ? <CheckIcon className="size-3" /> : <XIcon className="size-3" />}
      </span>
      {children}
    </li>
  );
}

function WaysToPay() {
  const { t } = useTranslation();
  const ways = [
    { icon: <CardIcon />, title: "billing.ways.onlineTitle", body: "billing.ways.onlineBody" },
    { icon: <BankIcon />, title: "billing.ways.offlineTitle", body: "billing.ways.offlineBody" },
  ] as const;
  return (
    <section className="flex flex-col gap-4">
      <h2 className="text-lg font-semibold">{t("billing.howToPayTitle")}</h2>
      <ul className="grid gap-4 md:grid-cols-2">
        {ways.map((w, i) => (
          <li
            key={w.title}
            style={stagger(i)}
            className="stagger flex gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm motion-safe:animate-fade-up"
          >
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand-dark">
              {w.icon}
            </span>
            <div>
              <h3 className="font-semibold">{t(w.title)}</h3>
              <p className="mt-1 text-sm text-slate-600">{t(w.body)}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

const INVOICE_STATUS_STYLE: Record<Invoice["status"], string> = {
  open: "bg-amber-100 text-amber-900 ring-amber-200",
  paid: "bg-emerald-100 text-emerald-900 ring-emerald-200",
  void: "bg-slate-100 text-slate-600 ring-slate-200",
};

function Invoices({ invoices, pay, fmt }: { invoices: Live<Invoice[]>; pay: Pay; fmt: Format }) {
  const { t } = useTranslation();
  const list = invoices.data;
  let body: ReactNode;
  if (invoices.error) {
    body = <Alert>{t("billing.invoicesError")}</Alert>;
  } else if (!list) {
    body = (
      <div role="status" aria-label={t("app.loading")} className="flex flex-col gap-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-10 animate-pulse rounded-lg bg-slate-100" />
        ))}
      </div>
    );
  } else if (list.length === 0) {
    body = (
      <div className="flex flex-col items-center gap-2 py-10 text-center motion-safe:animate-fade-in">
        <span className="grid size-12 place-items-center rounded-full bg-slate-100 text-slate-500">
          <ReceiptIcon className="size-6" />
        </span>
        <p className="font-semibold">{t("billing.noInvoicesTitle")}</p>
        <p className="max-w-sm text-sm text-slate-600">{t("billing.noInvoices", { days: INVOICE_LEAD_DAYS })}</p>
      </div>
    );
  } else {
    body = (
      <div className="-mx-4 overflow-x-auto sm:mx-0">
        <table className="w-full min-w-xl text-start text-sm">
          <thead className="text-xs text-slate-500">
            <tr className="border-b border-slate-200">
              <th className="px-4 py-2 text-start font-medium sm:ps-0">{t("billing.invoice.number")}</th>
              <th className="px-4 py-2 text-start font-medium">{t("billing.invoice.period")}</th>
              <th className="px-4 py-2 text-start font-medium">{t("billing.invoice.amount")}</th>
              <th className="px-4 py-2 text-start font-medium">{t("billing.invoice.status")}</th>
              <th className="px-4 py-2 sm:pe-0" />
            </tr>
          </thead>
          <tbody>
            {list.map((inv, i) => (
              <tr
                key={inv.id}
                style={stagger(i)}
                className="stagger border-b border-slate-100 transition-colors last:border-0 hover:bg-slate-50 motion-safe:animate-fade-in"
              >
                <td className="px-4 py-3 font-semibold sm:ps-0">#{inv.number}</td>
                <td className="px-4 py-3 text-slate-700">
                  {fmt.date(inv.periodStart.toMillis())} – {fmt.date(inv.periodEnd.toMillis())}
                </td>
                <td className="px-4 py-3">
                  <span className="font-medium tabular-nums">{fmt.money(inv.amountMillimes)}</span>
                  <span className="text-slate-500"> · {t(`billing.plans.${inv.plan}`)}</span>
                </td>
                <td className="px-4 py-3">
                  <span
                    className={cx(
                      "inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ring-1",
                      INVOICE_STATUS_STYLE[inv.status],
                    )}
                  >
                    {t(`billing.invoiceStatus.${inv.status}`)}
                  </span>
                  <p className="mt-1 text-xs text-slate-500">
                    {inv.status === "open" && t("billing.invoice.due", { date: fmt.date(inv.dueAt.toMillis()) })}
                    {inv.status === "paid" &&
                      inv.paidAt &&
                      t("billing.invoice.paidOn", { date: fmt.date(inv.paidAt.toMillis()) })}
                    {inv.payment && ` · ${t(`billing.operator.methods.${inv.payment.method}`)}`}
                  </p>
                </td>
                <td className="px-4 py-3 text-end sm:pe-0">
                  {inv.status === "open" && (
                    <Button
                      variant="primary"
                      disabled={pay.busy !== null}
                      onClick={() => {
                        pay.start(inv.id);
                      }}
                    >
                      {t("billing.invoice.pay")}
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  return (
    <Card className="shadow-sm">
      <h2 className="mb-4 text-lg font-semibold">{t("billing.invoicesTitle")}</h2>
      {body}
    </Card>
  );
}
