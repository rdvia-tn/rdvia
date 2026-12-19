import { formatLocale } from "@rdvia/i18n";
import {
  BILLING_PAYMENT_METHODS,
  DEFAULT_TIMEZONE,
  MAX_TRIAL_EXTENSION_DAYS,
  type BillingPaymentMethod,
  type CommandResults,
  type InvoiceView,
  type OperatorBusinessView,
} from "@rdvia/shared";
import { useCallback, useEffect, useMemo, useRef, useState, type SyntheticEvent } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { useBusiness } from "../business/BusinessProvider";
import { useConfirm } from "../components/confirm";
import { StoreIcon } from "../components/icons";
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  CardHeader,
  PageHeader,
  SectionTitle,
  SelectField,
  Spinner,
  TextField,
} from "../components/ui";
import { currentLanguage } from "../i18n";
import { describeError, run, type ShownError } from "../lib/api";
import { formatMillimes } from "../lib/money";
import { formatTime } from "../lib/time";
import { Businesses } from "../operator/Businesses";
import { businessNames } from "../operator/logic";
import { Users } from "../operator/Users";
import { AccountRequests } from "./AccountRequests";
import { formatDate } from "./logic";

type View = CommandResults["billing.get"];

/** Whether the person asked for less motion. jsdom has no `matchMedia`: no preference there. */
function reducedMotion(): boolean {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

/**
 * Operator page (Rdvia operators only). Account requests (ADR-0019); every business and every account, and "Open" to
 * work in a business like its owner for an hour (support access, ADR-0022); billing of a business (ADR-0015): record
 * a payment received outside Rdvia, cancel an invoice, extend the trial. Operators are not members: everything goes
 * through the `api` callable, which checks `platformAdmins` again.
 */
export function OperatorPage() {
  const { t } = useTranslation();
  const { confirm, dialog } = useConfirm();
  const navigate = useNavigate();
  const { enterSupport, supportEnded, dismissSupportEnded } = useBusiness();
  const [list, setList] = useState<{ businesses: OperatorBusinessView[]; truncated: boolean } | null>(null);
  const [listError, setListError] = useState<ShownError | null>(null);
  const [listBusy, setListBusy] = useState(false);
  const names = useMemo(() => businessNames(list?.businesses ?? []), [list]);
  const billingRef = useRef<HTMLDivElement>(null);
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

  function showBilling(id: string) {
    setView(null);
    void act(async () => {
      await fetchView(id);
      return null;
    });
  }

  function open(e: SyntheticEvent) {
    e.preventDefault();
    const id = businessId.trim();
    if (id) showBilling(id);
  }

  const loadList = useCallback(async () => {
    setListBusy(true);
    setListError(null);
    try {
      setList(await run({ type: "operator.listBusinesses" }));
    } catch (err) {
      setListError(describeError(err));
    } finally {
      setListBusy(false);
    }
  }, []);

  useEffect(() => {
    let live = true;
    run({ type: "operator.listBusinesses" }).then(
      (res) => {
        if (live) setList(res);
      },
      (err: unknown) => {
        if (live) setListError(describeError(err));
      },
    );
    return () => {
      live = false;
    };
  }, []);

  /** Support access (ADR-0022): the server opens the business for an hour, then the dashboard shows it. */
  async function openBusiness(b: OperatorBusinessView) {
    const sure = await confirm({
      title: t("support.businesses.open"),
      message: t("support.businesses.openConfirm", { name: b.name }),
    });
    if (!sure) return;
    setListBusy(true);
    setListError(null);
    try {
      const res = await run({ type: "support.open", businessId: b.businessId });
      enterSupport(b.businessId, b.name, Date.parse(res.expiresAt));
      void navigate("/home");
    } catch (err) {
      setListError(describeError(err));
      setListBusy(false);
    }
  }

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-5">
      <PageHeader title={t("billing.operator.title")} description={t("billing.operator.intro")} />
      {dialog}
      {supportEnded && (
        // The dashboard left a business other than with "Leave" (ADR-0022, ADR-0023): say which and why, instead of
        // a silent switch.
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            {supportEnded.reason === "deleted" ? (
              <Alert tone="success">{t("support.deleted", { name: supportEnded.name })}</Alert>
            ) : (
              <Alert tone="warning">
                {supportEnded.reason === "expired"
                  ? t("support.ended", {
                      name: supportEnded.name,
                      time: formatTime(
                        supportEnded.expiresAt,
                        Intl.DateTimeFormat().resolvedOptions().timeZone,
                        locale,
                      ),
                    })
                  : t("support.lost", { name: supportEnded.name })}
              </Alert>
            )}
          </div>
          <Button size="sm" variant="ghost" onClick={dismissSupportEnded}>
            {t("common.close")}
          </Button>
        </div>
      )}
      <AccountRequests />
      <Businesses
        businesses={list?.businesses ?? null}
        truncated={list?.truncated ?? false}
        error={listError}
        busy={listBusy}
        onRefresh={() => void loadList()}
        onOpen={(b) => void openBusiness(b)}
        onChanged={(changed) => {
          setList(
            (l) =>
              l && { ...l, businesses: l.businesses.map((x) => (x.businessId === changed.businessId ? changed : x)) },
          );
        }}
        onBilling={(b) => {
          setBusinessId(b.businessId);
          showBilling(b.businessId);
          // Focus follows, so keyboard and screen-reader users land on what they asked for (WCAG 2.4.3).
          billingRef.current?.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" });
          billingRef.current?.focus({ preventScroll: true });
        }}
      />
      <Users businessNames={names} />
      <div
        ref={billingRef}
        tabIndex={-1}
        role="region"
        aria-label={t("billing.operator.openTitle")}
        className="scroll-mt-20 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand"
      >
        <Card>
          <CardHeader
            icon={<StoreIcon className="size-4.5" />}
            title={t("billing.operator.openTitle")}
            hint={t("billing.operator.openHint")}
          />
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
      </div>
      {error && <Alert reference={error.ref}>{t(error.key)}</Alert>}
      {notice && <Alert tone="success">{notice}</Alert>}
      {busy && !view && <Spinner />}
      {view && (
        <>
          <Card className="motion-safe:animate-fade-up">
            <div className="flex flex-wrap items-center gap-3">
              <Avatar name={view.data.business.name} size="lg" />
              <div className="me-auto min-w-0">
                <h2 className="truncate text-lg font-medium text-ink-900">{view.data.business.name}</h2>
                <p className="text-sm break-all text-ink-500">
                  {t("billing.operator.owner", { uid: view.data.business.ownerUid })}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="brand">{t(`billing.plans.${view.data.subscription.plan}`)}</Badge>
                <Badge>{t("billing.operator.coveredUntil", { date: date(view.data.subscription.coveredUntil) })}</Badge>
              </div>
            </div>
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

const INVOICE_TONE = { open: "warning", paid: "success", void: "neutral" } as const satisfies Record<
  InvoiceView["status"],
  string
>;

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
  const { confirm, dialog } = useConfirm();
  const [method, setMethod] = useState<BillingPaymentMethod>("bank_transfer");
  const [reference, setReference] = useState("");
  const label = { number: `#${String(invoice.number)}`, amount: money(invoice.amountMillimes) };

  async function pay(e: SyntheticEvent) {
    e.preventDefault();
    const sure = await confirm({
      title: t("billing.operator.record"),
      message: t("billing.operator.recordConfirm", label),
    });
    if (sure) onPay(method, reference.trim() || null);
  }

  return (
    <Card>
      {dialog}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="text-base font-medium text-ink-900">
          {label.number} · {label.amount}
        </p>
        <Badge>{t(`billing.plans.${invoice.plan}`)}</Badge>
        <Badge tone={INVOICE_TONE[invoice.status]} dot>
          {t(`billing.invoiceStatus.${invoice.status}`)}
        </Badge>
      </div>
      <p className="mt-1 text-sm text-ink-500">
        {date(invoice.periodStart)} – {date(invoice.periodEnd)}
      </p>
      {invoice.status === "open" && (
        <form
          onSubmit={(e) => void pay(e)}
          className="mt-4 grid gap-3 border-t border-ink-100 pt-4 sm:grid-cols-3 sm:items-start"
        >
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
          <div className="flex flex-wrap gap-2 sm:pt-[1.625rem]">
            <Button type="submit" variant="primary" disabled={busy}>
              {t("billing.operator.record")}
            </Button>
            <Button
              variant="danger"
              disabled={busy}
              onClick={() => {
                void confirm({
                  title: t("billing.operator.void"),
                  message: t("billing.operator.voidConfirm", { number: label.number }),
                  danger: true,
                }).then((sure) => {
                  if (sure) onVoid();
                });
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
      <SectionTitle>{t("billing.operator.extendTitle")}</SectionTitle>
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
