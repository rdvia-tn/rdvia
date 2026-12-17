import { formatLocale } from "@rdvia/i18n";
import {
  BILLING_PAYMENT_METHODS,
  DEFAULT_TIMEZONE,
  MAX_TRIAL_EXTENSION_DAYS,
  type BillingPaymentMethod,
  type CommandResults,
  type InvoiceView,
} from "@rdvia/shared";
import { useState, type SyntheticEvent } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Button, Card, SelectField, Spinner, TextField } from "../components/ui";
import { currentLanguage } from "../i18n";
import { describeError, run, type ShownError } from "../lib/api";
import { formatMillimes } from "../lib/money";
import { AccountRequests } from "./AccountRequests";
import { formatDate } from "./logic";

type View = CommandResults["billing.get"];

/**
 * Operator billing page (Rdvia operators only, ADR-0015): open a business by id, record a payment received outside
 * Rdvia, cancel an invoice, extend the trial. Operators are not members: everything goes through the `api` callable,
 * which checks `platformAdmins` again.
 */
export function OperatorPage() {
  const { t } = useTranslation();
  const [businessId, setBusinessId] = useState("");
  const [view, setView] = useState<{ id: string; data: View } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ShownError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const locale = formatLocale(currentLanguage());
  const date = (iso: string) => formatDate(Date.parse(iso), DEFAULT_TIMEZONE, locale);
  const money = (m: number) => formatMillimes(m, locale);

  async function act(fn: () => Promise<string | null>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      setNotice(await fn());
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function fetchView(id: string) {
    setView({ id, data: await run({ type: "billing.get", businessId: id }) });
  }

  function open(e: SyntheticEvent) {
    e.preventDefault();
    const id = businessId.trim();
    if (!id) return;
    setView(null);
    void act(async () => {
      await fetchView(id);
      return null;
    });
  }

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold">{t("billing.operator.title")}</h1>
        <p className="text-sm text-slate-600">{t("billing.operator.intro")}</p>
      </div>
      <AccountRequests />
      <Card>
        <form onSubmit={open} className="flex flex-wrap items-end gap-3">
          <div className="min-w-64 flex-1">
            <TextField
              label={t("billing.operator.businessId")}
              value={businessId}
              required
              onChange={(e) => {
                setBusinessId(e.target.value);
              }}
            />
          </div>
          <Button type="submit" variant="primary" disabled={busy}>
            {t("billing.operator.load")}
          </Button>
        </form>
      </Card>
      {error && <Alert reference={error.ref}>{t(error.key)}</Alert>}
      {notice && (
        <p role="status" className="text-sm text-emerald-800">
          {notice}
        </p>
      )}
      {busy && !view && <Spinner />}
      {view && (
        <>
          <Card>
            <h2 className="font-semibold">{view.data.business.name}</h2>
            <p className="text-sm text-slate-600">
              {t("billing.operator.owner", { uid: view.data.business.ownerUid })}
            </p>
            <p className="mt-2 text-sm">
              {t(`billing.plans.${view.data.subscription.plan}`)} ·{" "}
              {t("billing.operator.coveredUntil", { date: date(view.data.subscription.coveredUntil) })}
            </p>
          </Card>
          {view.data.invoices.map((inv) => (
            <InvoiceCard
              key={inv.invoiceId}
              invoice={inv}
              busy={busy}
              date={date}
              money={money}
              onPay={(method, reference) =>
                void act(async () => {
                  const res = await run({
                    type: "billing.recordPayment",
                    businessId: view.id,
                    invoiceId: inv.invoiceId,
                    method,
                    reference,
                  });
                  await fetchView(view.id);
                  return t("billing.operator.recorded", { date: date(res.paidThrough) });
                })
              }
              onVoid={() =>
                void act(async () => {
                  await run({ type: "billing.voidInvoice", businessId: view.id, invoiceId: inv.invoiceId });
                  await fetchView(view.id);
                  return t("billing.operator.voided");
                })
              }
            />
          ))}
          <ExtendTrial
            busy={busy}
            onExtend={(days) =>
              void act(async () => {
                const res = await run({ type: "billing.extendTrial", businessId: view.id, days });
                await fetchView(view.id);
                return t("billing.operator.extended", { date: date(res.trialEndsAt) });
              })
            }
          />
        </>
      )}
    </div>
  );
}

function InvoiceCard({
  invoice,
  busy,
  date,
  money,
  onPay,
  onVoid,
}: {
  invoice: InvoiceView;
  busy: boolean;
  date: (iso: string) => string;
  money: (m: number) => string;
  onPay: (method: BillingPaymentMethod, reference: string | null) => void;
  onVoid: () => void;
}) {
  const { t } = useTranslation();
  const [method, setMethod] = useState<BillingPaymentMethod>("bank_transfer");
  const [reference, setReference] = useState("");
  const label = { number: `#${String(invoice.number)}`, amount: money(invoice.amountMillimes) };

  function pay(e: SyntheticEvent) {
    e.preventDefault();
    if (!window.confirm(t("billing.operator.recordConfirm", label))) return;
    onPay(method, reference.trim() || null);
  }

  return (
    <Card>
      <p className="font-semibold">
        {label.number} · {label.amount} · {t(`billing.plans.${invoice.plan}`)} ·{" "}
        {t(`billing.invoiceStatus.${invoice.status}`)}
      </p>
      <p className="text-sm text-slate-600">
        {date(invoice.periodStart)} – {date(invoice.periodEnd)}
      </p>
      {invoice.status === "open" && (
        <form onSubmit={pay} className="mt-4 grid gap-3 sm:grid-cols-3 sm:items-end">
          <SelectField
            label={t("billing.operator.method")}
            value={method}
            onChange={(e) => {
              setMethod(e.target.value as BillingPaymentMethod);
            }}
          >
            {BILLING_PAYMENT_METHODS.map((m) => (
              <option key={m} value={m}>
                {t(`billing.operator.methods.${m}`)}
              </option>
            ))}
          </SelectField>
          <TextField
            label={t("billing.operator.reference")}
            hint={t("billing.operator.referenceHint")}
            maxLength={80}
            value={reference}
            onChange={(e) => {
              setReference(e.target.value);
            }}
          />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" disabled={busy}>
              {t("billing.operator.record")}
            </Button>
            <Button
              variant="danger"
              disabled={busy}
              onClick={() => {
                if (window.confirm(t("billing.operator.voidConfirm", { number: label.number }))) onVoid();
              }}
            >
              {t("billing.operator.void")}
            </Button>
          </div>
        </form>
      )}
    </Card>
  );
}

function ExtendTrial({ busy, onExtend }: { busy: boolean; onExtend: (days: number) => void }) {
  const { t } = useTranslation();
  const [days, setDays] = useState("14");
  const n = Number(days);
  const valid = Number.isInteger(n) && n >= 1 && n <= MAX_TRIAL_EXTENSION_DAYS;
  return (
    <Card>
      <h2 className="mb-3 font-semibold">{t("billing.operator.extendTitle")}</h2>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) onExtend(n);
        }}
      >
        <TextField
          label={t("billing.operator.days")}
          type="number"
          min={1}
          max={MAX_TRIAL_EXTENSION_DAYS}
          value={days}
          onChange={(e) => {
            setDays(e.target.value);
          }}
        />
        <Button type="submit" disabled={busy || !valid}>
          {t("billing.operator.extend")}
        </Button>
      </form>
    </Card>
  );
}
