import { COLLECTIONS, type InvitationRecord, type MemberRecord } from "@rdvia/shared";
import { formatLocale } from "@rdvia/i18n";
import { collection, orderBy, query, where, type Timestamp } from "firebase/firestore";
import { useMemo, useState, type SyntheticEvent } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../auth/AuthProvider";
import { useLoadedBusiness } from "../business/BusinessProvider";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Alert, Button, Card, Spinner, TextField } from "../components/ui";
import { currentLanguage } from "../i18n";
import { describeError, run, type ShownError } from "../lib/api";
import { services as firebaseServices } from "../lib/firebase";
import { useLiveQuery } from "../lib/live";
import { inviteLink } from "./invite";

const formatDate = (ms: number, locale: string) =>
  new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric" }).format(ms);

/** Owner page: members, staff invitations (one-time links) and removal. */
export function TeamPage() {
  const { t } = useTranslation();
  const { businessId } = useLoadedBusiness();
  const { state } = useAuth();
  const { db } = firebaseServices();
  const myUid = state.status === "signedIn" ? state.user.uid : null;
  const locale = formatLocale(currentLanguage());
  const refs = useMemo(() => {
    const base = collection(db, COLLECTIONS.businesses, businessId, COLLECTIONS.members);
    const invitations = collection(db, COLLECTIONS.businesses, businessId, COLLECTIONS.invitations);
    return {
      members: query(base, orderBy("createdAt")),
      invitations: query(invitations, where("status", "==", "pending"), orderBy("createdAt", "desc")),
    };
  }, [db, businessId]);
  const members = useLiveQuery<MemberRecord<Timestamp>>(refs.members);
  const invitations = useLiveQuery<InvitationRecord<Timestamp>>(refs.invitations);
  const [error, setError] = useState<ShownError | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [toRemove, setToRemove] = useState<{ id: string; email: string } | null>(null);

  async function act(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <h1 className="text-2xl font-semibold">{t("team.title")}</h1>
      <p className="text-sm text-slate-600">{t("team.intro")}</p>
      {error && <Alert reference={error.ref}>{t(error.key)}</Alert>}

      <Card>
        <h2 className="mb-3 font-semibold">{t("team.members")}</h2>
        {members.data === undefined ? (
          <Spinner />
        ) : (
          <ul className="flex flex-col divide-y divide-slate-200">
            {members.data.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="flex flex-col">
                  <span className="text-sm font-medium" dir="ltr">
                    {m.email ?? t("team.noEmail")}
                    {m.id === myUid && <span className="text-slate-500"> ({t("team.you")})</span>}
                  </span>
                  <span className="text-xs text-slate-600">
                    {t(m.role === "owner" ? "team.owner" : "team.staffRole")}
                  </span>
                </span>
                {m.role !== "owner" && m.id !== myUid && (
                  <Button
                    variant="danger"
                    disabled={busy !== null}
                    onClick={() => {
                      setToRemove({ id: m.id, email: m.email ?? t("team.noEmail") });
                    }}
                  >
                    {t("team.remove")}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <InviteCard />

      <Card>
        <h2 className="mb-3 font-semibold">{t("team.pending")}</h2>
        {invitations.data === undefined ? (
          <Spinner />
        ) : invitations.data.length === 0 ? (
          <p className="text-sm text-slate-600">{t("team.noPending")}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-slate-200">
            {invitations.data.map((inv) => (
              <li key={inv.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="flex flex-col">
                  <span className="text-sm font-medium" dir="ltr">
                    {inv.email ?? t("team.anyEmail")}
                  </span>
                  <span className="text-xs text-slate-600">
                    {t("team.expires", { date: formatDate(inv.expiresAt.toMillis(), locale) })}
                  </span>
                </span>
                <Button
                  variant="danger"
                  disabled={busy !== null}
                  onClick={() =>
                    void act(`revoke:${inv.id}`, () =>
                      run({ type: "invitation.revoke", businessId, invitationId: inv.id }),
                    )
                  }
                >
                  {t("team.revoke")}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {toRemove && (
        <ConfirmDialog
          title={t("team.remove")}
          message={t("team.removeConfirm", { email: toRemove.email })}
          confirmLabel={t("team.remove")}
          danger
          onConfirm={() => {
            const member = toRemove;
            setToRemove(null);
            void act(`remove:${member.id}`, () => run({ type: "member.remove", businessId, uid: member.id }));
          }}
          onCancel={() => {
            setToRemove(null);
          }}
        />
      )}
    </div>
  );
}

function InviteCard() {
  const { t } = useTranslation();
  const { businessId } = useLoadedBusiness();
  const locale = formatLocale(currentLanguage());
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ShownError | null>(null);
  const [created, setCreated] = useState<{ link: string; expiresAt: string } | null>(null);
  const [copied, setCopied] = useState(false);

  async function submit(e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setCopied(false);
    try {
      const res = await run({ type: "invitation.create", businessId, email: email.trim() ? email.trim() : null });
      setCreated({
        link: inviteLink(window.location.origin, { businessId, invitationId: res.invitationId, token: res.token }),
        expiresAt: res.expiresAt,
      });
      setEmail("");
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <h2 className="mb-3 font-semibold">{t("team.invite")}</h2>
      <form className="flex flex-col gap-3" onSubmit={(e) => void submit(e)} noValidate>
        <TextField
          label={t("team.inviteEmail")}
          hint={t("team.inviteEmailHint")}
          type="email"
          dir="ltr"
          autoComplete="off"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
          }}
        />
        {error && <Alert reference={error.ref}>{t(error.key)}</Alert>}
        <div>
          <Button type="submit" variant="primary" disabled={busy}>
            {t("team.createLink")}
          </Button>
        </div>
      </form>
      {created && (
        <div className="mt-4 flex flex-col gap-2 rounded-lg border border-brand/40 bg-brand-soft p-3">
          <p className="text-sm font-semibold">{t("team.linkTitle")}</p>
          <p className="text-xs text-slate-700">
            {t("team.linkHint", { date: formatDate(Date.parse(created.expiresAt), locale) })}
          </p>
          <input
            readOnly
            dir="ltr"
            aria-label={t("team.linkTitle")}
            value={created.link}
            onFocus={(e) => {
              e.target.select();
            }}
            className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs"
          />
          <div className="flex items-center gap-2">
            <Button
              onClick={() => {
                // navigator.clipboard is missing outside secure contexts: the field stays selectable.
                navigator.clipboard
                  .writeText(created.link)
                  .then(() => {
                    setCopied(true);
                  })
                  .catch(() => undefined);
              }}
            >
              {t("team.copy")}
            </Button>
            {copied && (
              <span role="status" className="text-sm text-brand">
                {t("team.copied")}
              </span>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}
