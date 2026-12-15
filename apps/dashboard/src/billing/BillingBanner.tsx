import { formatLocale } from "@rdvia/i18n";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { useLoadedBusiness } from "../business/BusinessProvider";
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
        "border-b px-4 py-2 text-sm motion-safe:animate-slide-down",
        banner.kind === "suspended"
          ? "border-red-200 bg-red-50 text-red-900"
          : "border-amber-200 bg-amber-50 text-amber-900",
      )}
    >
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-3 gap-y-1">
        <span>{text}</span>
        <Link
          to="/billing"
          className="rounded-md font-semibold underline underline-offset-2 transition-colors hover:no-underline"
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
