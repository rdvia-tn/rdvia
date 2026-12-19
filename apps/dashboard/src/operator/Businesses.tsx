import { formatLocale } from "@rdvia/i18n";
import { DEFAULT_TIMEZONE, type OperatorBusinessView, type SubscriptionStatus } from "@rdvia/shared";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatDate } from "../billing/logic";
import { BusinessProfileForm } from "../business/BusinessProfileForm";
import { RefreshIcon, StoreIcon } from "../components/icons";
import { Alert, Avatar, Badge, Button, Card, CardHeader, EmptyState, SavedNote, Spinner } from "../components/ui";
import { currentLanguage } from "../i18n";
import { run, type ShownError } from "../lib/api";

const STATUS_TONE = {
  trialing: "info",
  active: "success",
  past_due: "warning",
  suspended: "danger",
} as const satisfies Record<SubscriptionStatus, string>;

/**
 * Operators: every business, newest first (ADR-0022). "Open" starts support access (the operator then works in the
 * business like its owner, for an hour); "Billing" shows its plan and invoices further down the page. "Edit" changes
 * its details (name, type, main language, phone) without opening it (ADR-0023), recorded in its audit log.
 */
export function Businesses({
  businesses,
  truncated,
  error,
  busy,
  onRefresh,
  onOpen,
  onBilling,
  onChanged,
}: {
  /** Null while the list loads. */
  businesses: OperatorBusinessView[] | null;
  truncated: boolean;
  error: ShownError | null;
  busy: boolean;
  onRefresh: () => void;
  onOpen: (business: OperatorBusinessView) => void;
  onBilling: (business: OperatorBusinessView) => void;
  /** A business whose details were just changed. */
  onChanged: (business: OperatorBusinessView) => void;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const editButtons = useRef(new Map<string, HTMLButtonElement>());
  const close = (businessId: string) => {
    setEditing(null);
    setSaved(false);
    // Back to the button that opened the panel (WCAG 2.4.3).
    editButtons.current.get(businessId)?.focus();
  };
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
                  ref={(el) => {
                    if (el) editButtons.current.set(b.businessId, el);
                    else editButtons.current.delete(b.businessId);
                  }}
                  size="sm"
                  disabled={busy}
                  aria-expanded={editing === b.businessId}
                  aria-controls={`edit-${b.businessId}`}
                  onClick={() => {
                    if (editing === b.businessId) close(b.businessId);
                    else {
                      setSaved(false);
                      setEditing(b.businessId);
                    }
                  }}
                >
                  {t("support.businesses.edit")}
                </Button>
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
              {editing === b.businessId && (
                <div
                  id={`edit-${b.businessId}`}
                  className="basis-full rounded-xl border border-ink-200 bg-ink-50/60 p-4 motion-safe:animate-fade-up"
                >
                  <p className="mb-4 text-sm text-ink-500">{t("support.businesses.editHint")}</p>
                  <BusinessProfileForm
                    initial={{ name: b.name, type: b.type, defaultLanguage: b.defaultLanguage, phone: b.phone }}
                    submitLabel={t("common.save")}
                    onSubmit={async (profile) => {
                      setSaved(false);
                      await run({ type: "operator.updateBusiness", businessId: b.businessId, profile });
                      onChanged({ ...b, ...profile, phone: profile.phone ?? null });
                      setSaved(true);
                    }}
                    onChange={() => {
                      setSaved(false);
                    }}
                    footer={
                      <>
                        <Button
                          onClick={() => {
                            close(b.businessId);
                          }}
                        >
                          {t("common.close")}
                        </Button>
                        {saved && <SavedNote>{t("common.saved")}</SavedNote>}
                      </>
                    }
                  />
                </div>
              )}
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
