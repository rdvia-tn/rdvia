import { formatLocale } from "@rdvia/i18n";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { useBusiness } from "../business/BusinessProvider";
import { AlertTriangleIcon, HeadsetIcon } from "../components/icons";
import { Button, cx } from "../components/ui";
import { currentLanguage } from "../i18n";
import { describeError, run, type ShownError } from "../lib/api";
import { formatTime } from "../lib/time";

/** From this long before the end, the banner warns and offers another hour (WCAG 2.2.1 Timing Adjustable). */
export const SUPPORT_WARNING_MS = 5 * 60_000;

/**
 * Shown on every page while a Rdvia operator works in a business they opened (ADR-0022): whose business this is,
 * when the access ends, and the way out. Near the end it warns, and one click opens the business for another hour.
 */
export function SupportBanner() {
  const { t } = useTranslation();
  const { support, business, enterSupport, leaveSupport } = useBusiness();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ShownError | null>(null);
  // The end this banner warns about: another hour (a new `expiresAt`) starts without the warning.
  const [warned, setWarned] = useState<number | null>(null);
  const expiresAt = support?.expiresAt;
  useEffect(() => {
    if (expiresAt === undefined) return;
    const id = setTimeout(
      () => {
        setWarned(expiresAt);
      },
      Math.max(0, expiresAt - SUPPORT_WARNING_MS - Date.now()),
    );
    return () => {
      clearTimeout(id);
    };
  }, [expiresAt]);

  if (!support || !business) return null;
  const { businessId } = support;
  const ending = warned === support.expiresAt;

  // The end time on the operator's own clock.
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const time = formatTime(support.expiresAt, zone, formatLocale(currentLanguage()));
  const name = business.name;

  async function leave() {
    setBusy(true);
    try {
      await run({ type: "support.close", businessId });
    } catch {
      // Leaving the screen must always work; the access then ends by itself at the time shown.
    }
    leaveSupport();
    void navigate("/operator");
  }

  async function extend() {
    setBusy(true);
    setError(null);
    try {
      const res = await run({ type: "support.open", businessId });
      enterSupport(businessId, name, Date.parse(res.expiresAt));
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      role="status"
      className={cx(
        "border-b px-4 py-2.5 text-sm motion-safe:animate-slide-down",
        ending ? "border-amber-200 bg-amber-50 text-amber-900" : "border-sky-200 bg-sky-50 text-sky-900",
      )}
    >
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-1.5 sm:px-2 lg:px-4">
        {ending ? <AlertTriangleIcon className="size-4.5 shrink-0" /> : <HeadsetIcon className="size-4.5 shrink-0" />}
        <span className="me-auto font-medium">{t(ending ? "support.ending" : "support.banner", { name, time })}</span>
        {ending && (
          <Button size="sm" variant="primary" disabled={busy} onClick={() => void extend()}>
            {t("support.extend")}
          </Button>
        )}
        <Button size="sm" disabled={busy} onClick={() => void leave()}>
          {t("support.leave")}
        </Button>
        {error && <p className="w-full">{t(error.key)}</p>}
      </div>
    </div>
  );
}
