import { formatLocale } from "@rdvia/i18n";
import { DEFAULT_TIMEZONE, type OperatorUserView } from "@rdvia/shared";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatDate } from "../billing/logic";
import { TeamIcon } from "../components/icons";
import { Alert, Avatar, Badge, Button, Card, CardHeader, EmptyState, Spinner, TextField } from "../components/ui";
import { currentLanguage } from "../i18n";
import { describeError, run, type ShownError } from "../lib/api";
import { matchesUser } from "./logic";

/**
 * Operators: every account, with the businesses it belongs to (ADR-0022). Read through the `api` callable, a page at
 * a time; the search looks through the accounts already shown.
 */
export function Users({ businessNames }: { businessNames: ReadonlyMap<string, string> }) {
  const { t } = useTranslation();
  const [users, setUsers] = useState<OperatorUserView[] | null>(null);
  const [nextPageToken, setNextPageToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ShownError | null>(null);
  const [search, setSearch] = useState("");
  const locale = formatLocale(currentLanguage());
  const date = (iso: string) => formatDate(Date.parse(iso), DEFAULT_TIMEZONE, locale);

  useEffect(() => {
    let live = true;
    run({ type: "operator.listUsers" }).then(
      (res) => {
        if (!live) return;
        setUsers(res.users);
        setNextPageToken(res.nextPageToken);
      },
      (err: unknown) => {
        if (live) setError(describeError(err));
      },
    );
    return () => {
      live = false;
    };
  }, []);

  async function more(pageToken: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await run({ type: "operator.listUsers", pageToken });
      setUsers((shown) => [...(shown ?? []), ...res.users]);
      setNextPageToken(res.nextPageToken);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  const shown = users?.filter((u) => matchesUser(u, businessNames, search)) ?? null;

  return (
    <Card className="flex flex-col gap-3">
      <CardHeader
        icon={<TeamIcon className="size-4.5" />}
        title={
          <span className="inline-flex items-center gap-2">
            {t("support.users.title")}
            {users !== null && users.length > 0 && <Badge>{users.length}</Badge>}
          </span>
        }
        hint={t("support.users.intro")}
      />
      {error && <Alert reference={error.ref}>{t(error.key)}</Alert>}
      {shown === null ? (
        !error && <Spinner />
      ) : (
        <>
          <TextField
            label={t("support.users.search")}
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
            }}
          />
          {shown.length === 0 ? (
            <EmptyState compact icon={<TeamIcon className="size-6" />} title={t("support.users.empty")} />
          ) : (
            <ul className="divide-y divide-ink-100">
              {shown.map((u) => (
                <li key={u.uid} className="flex flex-wrap items-start gap-3 py-3 last:pb-0">
                  <Avatar name={u.name ?? u.email ?? "?"} />
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="truncate font-medium text-ink-900" dir="auto">
                        {u.name ?? u.email ?? t("team.noEmail")}
                      </span>
                      {u.operator && <Badge tone="brand">{t("support.users.operator")}</Badge>}
                      {u.disabled && <Badge tone="danger">{t("support.users.disabled")}</Badge>}
                    </p>
                    {u.name && u.email && (
                      <p className="truncate text-sm text-ink-500">
                        <bdi dir="ltr">{u.email}</bdi>
                      </p>
                    )}
                    <p className="text-sm text-ink-500">
                      {[
                        ...u.providers.map((p) => providerLabel(p, t)),
                        ...(u.createdAt ? [t("support.users.created", { date: date(u.createdAt) })] : []),
                        u.lastSignInAt
                          ? t("support.users.lastSignIn", { date: date(u.lastSignInAt) })
                          : t("support.users.neverSignedIn"),
                      ].join(" · ")}
                    </p>
                    <p className="mt-1.5 flex flex-wrap gap-1.5">
                      {u.memberships.length === 0 ? (
                        <Badge>{t("support.users.noBusiness")}</Badge>
                      ) : (
                        u.memberships.map((m) => (
                          <Badge key={m.businessId} tone={m.role === "owner" ? "brand" : "info"}>
                            <span dir="auto">{businessNames.get(m.businessId) ?? m.businessId}</span>
                            {" · "}
                            {t(m.role === "owner" ? "team.owner" : "team.staffRole")}
                          </Badge>
                        ))
                      )}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {nextPageToken && (
            <div>
              <Button size="sm" disabled={busy} onClick={() => void more(nextPageToken)}>
                {t("support.users.more")}
              </Button>
            </div>
          )}
        </>
      )}
    </Card>
  );
}

function providerLabel(providerId: string, t: ReturnType<typeof useTranslation>["t"]): string {
  if (providerId === "password") return t("accountRequests.providers.password");
  if (providerId === "google.com") return t("accountRequests.providers.google");
  return providerId;
}
