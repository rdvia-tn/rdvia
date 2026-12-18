import { formatLocale } from "@rdvia/i18n";
import { useState } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { useBusiness } from "../business/BusinessProvider";
import { HeadsetIcon } from "../components/icons";
import { cx } from "../components/ui";
import { currentLanguage } from "../i18n";
import { run } from "../lib/api";
import { formatTime } from "../lib/time";

/**
 * Shown on every page while a Rdvia operator works in a business they opened (ADR-0022): whose business this is,
 * when the access ends, and the way out.
 */
export function SupportBanner() {
  const { t } = useTranslation();
  const { support, business, leaveSupport } = useBusiness();
  const navigate = useNavigate();
  const [leaving, setLeaving] = useState(false);
  if (!support || !business) return null;
  const { businessId, expiresAt } = support;

  // The end time on the operator's own clock.
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const time = formatTime(expiresAt, zone, formatLocale(currentLanguage()));

  async function leave() {
    setLeaving(true);
    try {
      await run({ type: "support.close", businessId });
    } catch {
      // Leaving the screen must always work; the access then ends by itself at the time shown.
    }
    leaveSupport();
    void navigate("/operator");
  }

  return (
    <div
      role="status"
      className="border-b border-sky-200 bg-sky-50 px-4 py-2.5 text-sm text-sky-900 motion-safe:animate-slide-down"
    >
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-1.5 sm:px-2 lg:px-4">
        <HeadsetIcon className="size-4.5 shrink-0" />
        <span className="me-auto font-medium">{t("support.banner", { name: business.name, time })}</span>
        <button
          type="button"
          disabled={leaving}
          onClick={() => void leave()}
          className={cx(
            "rounded-lg bg-sky-700 px-3 py-1 text-xs font-medium text-white transition-colors duration-150",
            "hover:bg-sky-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-700",
            "disabled:opacity-60",
          )}
        >
          {t("support.leave")}
        </button>
      </div>
    </div>
  );
}
