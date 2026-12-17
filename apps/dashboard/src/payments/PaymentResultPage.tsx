import { useTranslation } from "react-i18next";
import { LanguageSwitcher } from "../components/LanguageSwitcher";
import { Card } from "../components/ui";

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
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 p-6">
      <div className="flex items-center justify-between">
        <span className="text-lg font-bold text-brand">{t("app.name")}</span>
        <LanguageSwitcher />
      </div>
      <Card>
        <h1 className="mb-2 text-xl font-semibold">
          {t(outcome === "paid" ? "paymentResult.paidTitle" : "paymentResult.failedTitle")}
        </h1>
        <p className="text-slate-700">
          {t(outcome === "paid" ? "paymentResult.paidBody" : "paymentResult.failedBody")}
        </p>
      </Card>
    </main>
  );
}
