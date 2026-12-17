import { formatLocale } from "@rdvia/i18n";
import { DEFAULT_TIMEZONE, type AccountRequestView } from "@rdvia/shared";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Button, Card, Spinner } from "../components/ui";
import { currentLanguage } from "../i18n";
import { describeError, run, type ShownError } from "../lib/api";
import { formatDate } from "./logic";

/**
 * Operators: the accounts waiting for approval (ADR-0019), oldest first, with Approve and Reject. A new account can
 * set up a business only once approved. Everything goes through the `api` callable, which checks `platformAdmins`.
 */
export function AccountRequests() {
  const { t } = useTranslation();
  const [requests, setRequests] = useState<AccountRequestView[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ShownError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const locale = formatLocale(currentLanguage());

  const act = useCallback(async (fn: () => Promise<string | null>) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      setNotice(await fn());
      setRequests((await run({ type: "accountRequest.list" })).requests);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    let live = true;
    run({ type: "accountRequest.list" }).then(
      (res) => {
        if (live) setRequests(res.requests);
      },
      (err: unknown) => {
        if (live) setError(describeError(err));
      },
    );
    return () => {
      live = false;
    };
  }, []);

  function decide(request: AccountRequestView, decision: "approve" | "reject") {
    const email = request.email ?? t("accountRequests.noEmail");
    if (decision === "reject" && !window.confirm(t("accountRequests.rejectConfirm", { email }))) return;
    void act(async () => {
      await run({ type: "accountRequest.decide", uid: request.uid, decision });
      return t(decision === "approve" ? "accountRequests.approved" : "accountRequests.rejected", { email });
    });
  }

  return (
    <Card className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">{t("accountRequests.title")}</h2>
          <p className="text-sm text-slate-600">{t("accountRequests.intro")}</p>
        </div>
        <Button
          disabled={busy}
          onClick={() => {
            void act(() => Promise.resolve(null));
          }}
        >
          {t("accountRequests.refresh")}
        </Button>
      </div>
      {error && <Alert reference={error.ref}>{t(error.key)}</Alert>}
      {notice && (
        <p role="status" className="text-sm text-emerald-800">
          {notice}
        </p>
      )}
      {requests === null ? (
        !error && <Spinner />
      ) : requests.length === 0 ? (
        <p className="text-sm text-slate-600">{t("accountRequests.empty")}</p>
      ) : (
        <ul className="divide-y divide-slate-200">
          {requests.map((r) => (
            <li key={r.uid} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="truncate font-medium" dir="ltr">
                  {r.email ?? t("accountRequests.noEmail")}
                </p>
                <p className="text-sm text-slate-600">
                  {r.providers.map((p) => providerLabel(p, t)).join(" · ")}
                  {r.providers.length > 0 && " · "}
                  {t("accountRequests.requestedAt", {
                    date: formatDate(Date.parse(r.requestedAt), DEFAULT_TIMEZONE, locale),
                  })}
                </p>
              </div>
              <div className="flex gap-2">
                <Button
                  variant="primary"
                  disabled={busy}
                  onClick={() => {
                    decide(r, "approve");
                  }}
                >
                  {t("accountRequests.approve")}
                </Button>
                <Button
                  disabled={busy}
                  onClick={() => {
                    decide(r, "reject");
                  }}
                >
                  {t("accountRequests.reject")}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function providerLabel(providerId: string, t: ReturnType<typeof useTranslation>["t"]): string {
  if (providerId === "password") return t("accountRequests.providers.password");
  if (providerId === "google.com") return t("accountRequests.providers.google");
  return providerId;
}
