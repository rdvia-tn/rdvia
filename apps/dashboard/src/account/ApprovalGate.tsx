import { COLLECTIONS, type AccountRequestRecord } from "@rdvia/shared";
import { doc } from "firebase/firestore";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../auth/AuthProvider";
import { AlertCircleIcon, CheckIcon, HourglassIcon } from "../components/icons";
import { OutsideHeader } from "../components/OutsideHeader";
import { Alert, Card, Spinner, cx } from "../components/ui";
import { describeError, run, type ShownError } from "../lib/api";
import { services } from "../lib/firebase";
import { useLiveDoc } from "../lib/live";

/**
 * New accounts wait for a Rdvia operator's approval before they set up a business (ADR-0019). Shows `children` once
 * the account is approved. Until then it asks for approval (once) and says where the account stands; the page opens
 * by itself when an operator approves. The server checks again on `business.create`.
 */
export function ApprovalGate({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const { state } = useAuth();
  const uid = state.status === "signedIn" ? state.user.uid : null;
  const ref = useMemo(() => (uid ? doc(services().db, COLLECTIONS.accountRequests, uid) : null), [uid]);
  const { data: request, error: readError } = useLiveDoc<AccountRequestRecord<unknown>>(ref);
  const asked = useRef(false);
  const [error, setError] = useState<ShownError | null>(null);

  useEffect(() => {
    // No request yet: ask once. The live document then shows it as pending.
    if (!ref || request !== null || readError || asked.current) return;
    asked.current = true;
    run({ type: "account.requestAccess" }).catch((err: unknown) => {
      setError(describeError(err));
    });
  }, [ref, request, readError]);

  if (request?.status === "approved") return children;
  if (request === undefined) return <Spinner />;
  const declined = request?.status === "rejected";
  return (
    <div className="mx-auto flex min-h-dvh max-w-3xl flex-col gap-8 px-4 py-6 sm:py-8">
      <OutsideHeader
        links={[
          { to: "/profile", label: t("nav.profile") },
          { to: "/account", label: t("nav.account") },
        ]}
      />
      <Card className="flex flex-col items-center gap-3 text-center motion-safe:animate-fade-up sm:px-10 sm:py-12">
        <span
          aria-hidden
          className={cx(
            "relative mb-2 grid size-16 place-items-center rounded-full",
            declined ? "bg-red-50 text-red-600" : "bg-brand-50 text-brand",
          )}
        >
          {/* A slow ring around the hourglass says "in progress" without a spinner. */}
          {!declined && (
            <span className="absolute inset-0 rounded-full ring-2 ring-brand/40 motion-safe:animate-ring" />
          )}
          {declined ? <AlertCircleIcon className="size-7" /> : <HourglassIcon className="size-7" />}
        </span>
        <h1 className="text-2xl font-semibold text-ink-900">
          {t(declined ? "approval.declinedTitle" : "approval.waitingTitle")}
        </h1>
        <p className="max-w-prose text-ink-600">{t(declined ? "approval.declinedText" : "approval.waitingText")}</p>
        {!declined && (
          <>
            <ol className="mt-5 grid w-full max-w-xl gap-3 text-start sm:grid-cols-3">
              {(["created", "review", "setup"] as const).map((step, i) => (
                <li
                  key={step}
                  aria-current={i === 1 ? "step" : undefined}
                  className={cx(
                    "stagger flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-sm motion-safe:animate-fade-up sm:flex-col sm:items-start",
                    i === 0 && "border-emerald-200 bg-emerald-50 text-emerald-900",
                    i === 1 && "border-brand/30 bg-brand-50 font-medium text-brand-800 shadow-card",
                    i === 2 && "border-ink-100 bg-ink-50 text-ink-400",
                  )}
                  style={{ "--stagger": i + 1 } as CSSProperties}
                >
                  <span
                    aria-hidden
                    className={cx(
                      "grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold",
                      i === 0 && "bg-emerald-600 text-white",
                      i === 1 && "bg-brand text-white",
                      i === 2 && "bg-ink-200 text-ink-500",
                    )}
                  >
                    {i === 0 ? <CheckIcon className="size-3.5" /> : i + 1}
                  </span>
                  {t(`approvalSteps.${step}`)}
                </li>
              ))}
            </ol>
            <p className="mt-2 text-xs text-ink-400">{t("approvalSteps.hint")}</p>
          </>
        )}
      </Card>
      {error && <Alert reference={error.ref}>{t(error.key)}</Alert>}
      {readError && !error && <Alert>{t("errors.generic")}</Alert>}
    </div>
  );
}
