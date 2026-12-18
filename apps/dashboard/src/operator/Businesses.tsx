import { formatLocale } from "@rdvia/i18n";
import { DEFAULT_TIMEZONE, type OperatorBusinessView, type SubscriptionStatus } from "@rdvia/shared";
import { useTranslation } from "react-i18next";
import { formatDate } from "../billing/logic";
import { RefreshIcon, StoreIcon } from "../components/icons";
import { Alert, Avatar, Badge, Button, Card, CardHeader, EmptyState, Spinner } from "../components/ui";
import { currentLanguage } from "../i18n";
import type { ShownError } from "../lib/api";

const STATUS_TONE = {
  trialing: "info",
  active: "success",
  past_due: "warning",
  suspended: "danger",
} as const satisfies Record<SubscriptionStatus, string>;

/**
 * Operators: every business, newest first (ADR-0022). "Open" starts support access (the operator then works in the
 * business like its owner, for an hour); "Billing" shows its plan and invoices further down the page.
 */
export function Businesses({
  businesses,
  truncated,
  error,
  busy,
  onRefresh,
  onOpen,
  onBilling,
}: {
  /** Null while the list loads. */
  businesses: OperatorBusinessView[] | null;
  truncated: boolean;
  error: ShownError | null;
  busy: boolean;
  onRefresh: () => void;
  onOpen: (business: OperatorBusinessView) => void;
  onBilling: (business: OperatorBusinessView) => void;
}) {
  const { t } = useTranslation();
  const locale = formatLocale(currentLanguage());
  const date = (iso: string) => formatDate(Date.parse(iso), DEFAULT_TIMEZONE, locale);

  return (
    <Card className="flex flex-col gap-3">
      <CardHeader
        icon={<StoreIcon className="size-4.5" />}
        title={
          <span className="inline-flex items-center gap-2">
            {t("support.businesses.title")}
            {businesses !== null && businesses.length > 0 && <Badge>{businesses.length}</Badge>}
          </span>
        }
        hint={t("support.businesses.intro")}
        actions={
          <Button size="sm" icon={<RefreshIcon className="size-4" />} disabled={busy} onClick={onRefresh}>
            {t("support.businesses.refresh")}
          </Button>
        }
      />
      {error && <Alert reference={error.ref}>{t(error.key)}</Alert>}
      {businesses === null ? (
        !error && <Spinner />
      ) : businesses.length === 0 ? (
        <EmptyState compact icon={<StoreIcon className="size-6" />} title={t("support.businesses.emptyTitle")}>
          {t("support.businesses.empty")}
        </EmptyState>
      ) : (
        <ul className="divide-y divide-ink-100">
          {businesses.map((b) => (
            <li key={b.businessId} className="flex flex-wrap items-center gap-3 py-3 last:pb-0">
              <Avatar name={b.name} />
              <div className="me-auto min-w-0">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="truncate font-medium text-ink-900" dir="auto">
                    {b.name}
                  </span>
                  {b.subscription ? (
                    <Badge tone={STATUS_TONE[b.subscription.status]} dot>
                      {t(`billing.status.${b.subscription.status}`)}
                    </Badge>
                  ) : (
                    <Badge>{t("support.businesses.noPlan")}</Badge>
                  )}
                  {!b.onboarded && <Badge tone="warning">{t("support.businesses.settingUp")}</Badge>}
                </p>
                <p className="text-sm text-ink-500">
                  {t(`business.types.${b.type}`)}
                  {" · "}
                  {t("support.businesses.owner", { email: b.owner.email ?? t("team.noEmail") })}
                </p>
                <p className="text-sm text-ink-500">
                  {t("support.businesses.members", { count: b.members })}
                  {" · "}
                  {t("support.businesses.created", { date: date(b.createdAt) })}
                </p>
              </div>
              <div className="flex gap-2">
                <Button
                  variant="primary"
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    onOpen(b);
                  }}
                >
                  {t("support.businesses.open")}
                </Button>
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    onBilling(b);
                  }}
                >
                  {t("support.businesses.billing")}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {truncated && (
        <p className="text-sm text-ink-500">{t("support.businesses.truncated", { count: businesses?.length ?? 0 })}</p>
      )}
    </Card>
  );
}
