import { formatLocale } from "@rdvia/i18n";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { useLoadedBusiness } from "../business/BusinessProvider";
import { AlertTriangleIcon, ClockIcon } from "../components/icons";
import { cx } from "../components/ui";
import { currentLanguage } from "../i18n";
import { bannerFor, businessEntitlements, formatDate } from "./logic";
import { useNow } from "./useNow";

/** Billing reminder on every page for owners: trial ending, payment due, assistant paused (ADR-0015). */
export function BillingBanner() {
  const { t } = useTranslation();
  const { business, role } = useLoadedBusiness();
  const now = useNow();
  if (role !== "owner") return null;
  const e = businessEntitlements(business.subscription, now);
  const banner = e ? bannerFor(e, now) : null;
  if (!banner) return null;

  const date = (ms: number) => formatDate(ms, business.timezone, formatLocale(currentLanguage()));
  const text =
    banner.kind === "suspended"
      ? t("billing.banner.suspended")
      : banner.kind === "pastDue"
        ? t("billing.banner.pastDue", { date: date(banner.date) })
        : t("billing.banner.trialEnding", { date: date(banner.date) });
  return (
    <div
      role="status"
      className={cx(
        "border-b px-4 py-2.5 text-sm motion-safe:animate-slide-down",
        banner.kind === "suspended"
          ? "border-red-200 bg-red-50 text-red-900"
          : "border-amber-200 bg-amber-50 text-amber-900",
      )}
    >
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-1.5 sm:px-2 lg:px-4">
        {banner.kind === "trialEnding" ? (
          <ClockIcon className="size-4.5 shrink-0" />
        ) : (
          <AlertTriangleIcon className="size-4.5 shrink-0" />
        )}
        <span className="me-auto font-medium">{text}</span>
        <Link
          to="/billing"
          className={cx(
            "rounded-lg px-3 py-1 text-xs font-medium text-white transition-colors duration-150",
            "focus-visible:outline-2 focus-visible:outline-offset-2",
            banner.kind === "suspended"
              ? "bg-red-700 hover:bg-red-800 focus-visible:outline-red-700 dark:bg-red-500 dark:text-ink-950 dark:hover:bg-red-400"
              : "bg-amber-700 hover:bg-amber-800 focus-visible:outline-amber-700 dark:bg-amber-400 dark:text-ink-950 dark:hover:bg-amber-500",
          )}
        >
          {/* Something to pay: say so; otherwise point to the page. */}
          {banner.kind !== "trialEnding" && business.subscription?.openInvoiceId
            ? t("billing.banner.payNow")
            : t("billing.banner.action")}
        </Link>
      </div>
    </div>
  );
}
