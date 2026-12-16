import { COLLECTIONS, type AccountRequestRecord } from "@rdvia/shared";
import { doc } from "firebase/firestore";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../auth/AuthProvider";
import { OutsideHeader } from "../components/OutsideHeader";
import { Alert, Card, Spinner } from "../components/ui";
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
    <div className="mx-auto flex min-h-dvh max-w-3xl flex-col gap-6 px-4 py-8">
      <OutsideHeader links={[{ to: "/account", label: t("nav.account") }]} />
      <Card className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">{t(declined ? "approval.declinedTitle" : "approval.waitingTitle")}</h1>
        <p className="text-slate-700">{t(declined ? "approval.declinedText" : "approval.waitingText")}</p>
      </Card>
      {error && <Alert reference={error.ref}>{t(error.key)}</Alert>}
      {readError && !error && <Alert>{t("errors.generic")}</Alert>}
    </div>
  );
}
