import { useTranslation } from "react-i18next";
import { LanguageSwitcher } from "../components/LanguageSwitcher";
import { AlertCircleIcon, CheckIcon } from "../components/icons";
import { Card, Logo, cx } from "../components/ui";

/** Public pages the payment gateway redirects clients to (no sign-in): `<base>/paid` and `<base>/payment-failed`. */
export function paymentOutcome(pathname: string, base: string): "paid" | "failed" | null {
  if (pathname === `${base}/paid`) return "paid";
  if (pathname === `${base}/payment-failed`) return "failed";
  return null;
}

/**
 * Public page the payment gateway sends the client to after paying (PAYMENT_SUCCESS_URL) or failing
 * (PAYMENT_FAIL_URL). No sign-in and no data: the booking is confirmed by the server from the gateway's verified
 * status, never from this page, and the client hears back on WhatsApp.
 */
export function PaymentResultPage({ outcome }: { outcome: "paid" | "failed" }) {
  const { t } = useTranslation();
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-5 p-6">
      <div className="flex items-center justify-between">
        <Logo />
        <LanguageSwitcher />
      </div>
      <Card className="flex flex-col items-center gap-3 py-8 text-center motion-safe:animate-fade-up">
        <span
          aria-hidden
          className={cx(
            "relative grid size-16 place-items-center rounded-full motion-safe:animate-pop",
            outcome === "paid" ? "bg-emerald-100 text-emerald-700" : "bg-red-100 text-red-600",
          )}
        >
          {outcome === "paid" && (
            <span className="absolute inset-0 rounded-full ring-2 ring-emerald-400/50 motion-safe:animate-ring" />
          )}
          {outcome === "paid" ? <CheckIcon className="size-8" /> : <AlertCircleIcon className="size-8" />}
        </span>
        <h1 className="text-xl font-semibold text-ink-900">
          {t(outcome === "paid" ? "paymentResult.paidTitle" : "paymentResult.failedTitle")}
        </h1>
        <p className="max-w-xs text-sm text-ink-600">
          {t(outcome === "paid" ? "paymentResult.paidBody" : "paymentResult.failedBody")}
        </p>
      </Card>
    </main>
  );
}
