import { formatLocale } from "@rdvia/i18n";
import { DEFAULT_TIMEZONE, type AccountRequestView } from "@rdvia/shared";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useConfirm } from "../components/confirm";
import { CheckIcon, RefreshIcon, UserIcon } from "../components/icons";
import { Alert, Avatar, Badge, Button, Card, CardHeader, EmptyState, Spinner } from "../components/ui";
import { currentLanguage } from "../i18n";
import { describeError, run, type ShownError } from "../lib/api";
import { formatDate } from "./logic";

/**
 * Operators: the accounts waiting for approval (ADR-0019), oldest first, with Approve and Reject. A new account can
 * set up a business only once approved. Everything goes through the `api` callable, which checks `platformAdmins`.
 */
export function AccountRequests() {
  const { t } = useTranslation();
  const { confirm, dialog } = useConfirm();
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

  async function decide(request: AccountRequestView, decision: "approve" | "reject") {
    const email = request.email ?? t("accountRequests.noEmail");
    if (decision === "reject") {
      const sure = await confirm({
        title: t("accountRequests.reject"),
        message: t("accountRequests.rejectConfirm", { email }),
        danger: true,
      });
      if (!sure) return;
    }
    void act(async () => {
      await run({ type: "accountRequest.decide", uid: request.uid, decision });
      return t(decision === "approve" ? "accountRequests.approved" : "accountRequests.rejected", { email });
    });
  }

  return (
    <Card className="flex flex-col gap-3">
      {dialog}
      <CardHeader
        icon={<UserIcon className="size-4.5" />}
        title={
          <span className="inline-flex items-center gap-2">
            {t("accountRequests.title")}
            {requests !== null && requests.length > 0 && <Badge tone="warning">{requests.length}</Badge>}
          </span>
        }
        hint={t("accountRequests.intro")}
        actions={
          <Button
            size="sm"
            icon={<RefreshIcon className="size-4" />}
            disabled={busy}
            onClick={() => {
              void act(() => Promise.resolve(null));
            }}
          >
            {t("accountRequests.refresh")}
          </Button>
        }
      />
      {error && <Alert reference={error.ref}>{t(error.key)}</Alert>}
      {notice && <Alert tone="success">{notice}</Alert>}
      {requests === null ? (
        !error && <Spinner />
      ) : requests.length === 0 ? (
        <EmptyState compact icon={<CheckIcon className="size-6" />} title={t("accountRequests.emptyTitle")}>
          {t("accountRequests.empty")}
        </EmptyState>
      ) : (
        <ul className="divide-y divide-ink-100">
          {requests.map((r) => (
            <li key={r.uid} className="flex flex-wrap items-center gap-3 py-3 last:pb-0">
              <Avatar name={r.email ?? "?"} />
              <div className="me-auto min-w-0">
                <p className="truncate font-medium text-ink-900">
                  <bdi dir={r.email ? "ltr" : undefined}>{r.email ?? t("accountRequests.noEmail")}</bdi>
                </p>
                <p className="text-sm text-ink-500">
                  {r.providers
                    .map((p) => {
                      const key = providerKey(p);
                      return key ? t(key) : p;
                    })
                    .join(" · ")}
                  {r.providers.length > 0 && " · "}
                  {t("accountRequests.requestedAt", {
                    date: formatDate(Date.parse(r.requestedAt), DEFAULT_TIMEZONE, locale),
                  })}
                </p>
              </div>
              <div className="flex gap-2">
                <Button
                  variant="primary"
                  size="sm"
                  icon={<CheckIcon className="size-4" />}
                  disabled={busy}
                  onClick={() => {
                    void decide(r, "approve");
                  }}
                >
                  {t("accountRequests.approve")}
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    void decide(r, "reject");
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

/** The string key of a sign-in method, or null for one shown as it is (a `t` parameter is too deep a type here). */
function providerKey(
  providerId: string,
): "accountRequests.providers.password" | "accountRequests.providers.google" | null {
  if (providerId === "password") return "accountRequests.providers.password";
  if (providerId === "google.com") return "accountRequests.providers.google";
  return null;
}
