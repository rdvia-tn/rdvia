import { formatLocale } from "@rdvia/i18n";
import { DEFAULT_TIMEZONE, type OperatorUserView } from "@rdvia/shared";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../auth/AuthProvider";
import { formatDate } from "../billing/logic";
import { TeamIcon } from "../components/icons";
import { Alert, Avatar, Badge, Button, Card, CardHeader, EmptyState, Spinner, TextField } from "../components/ui";
import { currentLanguage } from "../i18n";
import { describeError, run, type ShownError } from "../lib/api";
import { matchesUser } from "./logic";
import { UserActions } from "./UserActions";

/**
 * Operators: every account, with the businesses it belongs to (ADR-0022). Read through the `api` callable, a page at
 * a time; the search looks through the accounts already shown. "Manage" opens what a super admin can do to an
 * account (ADR-0023), on every account but their own.
 */
export function Users({ businessNames }: { businessNames: ReadonlyMap<string, string> }) {
  const { t } = useTranslation();
  const [users, setUsers] = useState<OperatorUserView[] | null>(null);
  const [nextPageToken, setNextPageToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ShownError | null>(null);
  const [search, setSearch] = useState("");
  const [managing, setManaging] = useState<string | null>(null);
  const [deleted, setDeleted] = useState<string | null>(null);
  // The deleted account's row took keyboard focus with it: move it to the message that says so (WCAG 2.4.3).
  const deletedNotice = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (deleted) deletedNotice.current?.focus();
  }, [deleted]);
  const { state } = useAuth();
  const me = state.status === "signedIn" ? state.user.uid : null;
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
      {deleted && (
        <div ref={deletedNotice} tabIndex={-1} className="outline-none">
          <Alert tone="success">{t("support.users.deleted", { email: deleted })}</Alert>
        </div>
      )}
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
                      {u.uid === me && <Badge>{t("support.users.you")}</Badge>}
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
                        ...u.providers.map((p) => {
                          const key = providerKey(p);
                          return key ? t(key) : p;
                        }),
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
                  {u.uid !== me && (
                    <Button
                      size="sm"
                      variant="secondary"
                      aria-expanded={managing === u.uid}
                      aria-controls={`manage-${u.uid}`}
                      onClick={() => {
                        setManaging(managing === u.uid ? null : u.uid);
                      }}
                    >
                      {t("support.users.manage")}
                    </Button>
                  )}
                  {managing === u.uid && (
                    <div id={`manage-${u.uid}`} className="w-full">
                      <UserActions
                        user={u}
                        onChanged={(next) => {
                          setUsers((list) => list?.map((x) => (x.uid === next.uid ? next : x)) ?? null);
                        }}
                        onDeleted={() => {
                          setUsers((list) => list?.filter((x) => x.uid !== u.uid) ?? null);
                          setManaging(null);
                          setDeleted(u.email ?? u.name ?? u.uid);
                        }}
                      />
                    </div>
                  )}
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

/** The string key of a sign-in method, or null for one shown as it is (a `t` parameter is too deep a type here). */
function providerKey(
  providerId: string,
): "accountRequests.providers.password" | "accountRequests.providers.google" | null {
  if (providerId === "password") return "accountRequests.providers.password";
  if (providerId === "google.com") return "accountRequests.providers.google";
  return null;
}
