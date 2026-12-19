import { COLLECTIONS, type InvitationRecord, type MemberRecord } from "@rdvia/shared";
import { formatLocale } from "@rdvia/i18n";
import { collection, orderBy, query, where, type Timestamp } from "firebase/firestore";
import { useMemo, useState, type SyntheticEvent } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../auth/AuthProvider";
import { useLoadedBusiness } from "../business/BusinessProvider";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { CopyIcon, LinkIcon, MailIcon, TrashIcon } from "../components/icons";
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  inputClass,
  PageHeader,
  ROW_ICON,
  SavedNote,
  SectionTitle,
  Spinner,
  TextField,
  cx,
} from "../components/ui";
import { currentLanguage } from "../i18n";
import { describeError, run, type ShownError } from "../lib/api";
import { appUrl } from "../lib/base";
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
    <div className="mx-auto flex max-w-3xl flex-col gap-5">
      <PageHeader title={t("team.title")} description={t("team.intro")} />
      {error && <Alert reference={error.ref}>{t(error.key)}</Alert>}

      <Card>
        <SectionTitle>{t("team.members")}</SectionTitle>
        {members.data === undefined ? (
          <Spinner />
        ) : (
          <ul className="flex flex-col divide-y divide-ink-100">
            {members.data.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center gap-3 py-3 first:pt-0 last:pb-0">
                <Avatar name={m.email ?? "?"} />
                <span className="me-auto flex min-w-0 flex-col gap-1">
                  <span className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink-900">
                    <bdi dir="ltr" className="truncate">
                      {m.email ?? t("team.noEmail")}
                    </bdi>
                    {m.id === myUid && <Badge>{t("team.you")}</Badge>}
                  </span>
                  <span>
                    <Badge tone={m.role === "owner" ? "brand" : "info"}>
                      {t(m.role === "owner" ? "team.owner" : "team.staffRole")}
                    </Badge>
                  </span>
                </span>
                {m.role !== "owner" && m.id !== myUid && (
                  <Button
                    variant="danger"
                    size="sm"
                    icon={<TrashIcon className="size-4" />}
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
        <SectionTitle>{t("team.pending")}</SectionTitle>
        {invitations.data === undefined ? (
          <Spinner />
        ) : invitations.data.length === 0 ? (
          <EmptyState compact icon={<MailIcon className="size-6" />} title={t("team.noPendingTitle")}>
            {t("team.noPending")}
          </EmptyState>
        ) : (
          <ul className="flex flex-col divide-y divide-ink-100">
            {invitations.data.map((inv) => (
              <li key={inv.id} className="flex flex-wrap items-center gap-3 py-3 first:pt-0 last:pb-0">
                <span aria-hidden className={ROW_ICON}>
                  <MailIcon className="size-4.5" />
                </span>
                <span className="me-auto flex min-w-0 flex-col">
                  <bdi className="truncate text-sm font-medium text-ink-900" dir={inv.email ? "ltr" : undefined}>
                    {inv.email ?? t("team.anyEmail")}
                  </bdi>
                  <span className="text-xs text-ink-500">
                    {t("team.expires", { date: formatDate(inv.expiresAt.toMillis(), locale) })}
                  </span>
                </span>
                <Button
                  variant="danger"
                  size="sm"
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
          title={t("team.removeTitle")}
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
        link: inviteLink(appUrl(window.location.origin), {
          businessId,
          invitationId: res.invitationId,
          token: res.token,
        }),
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
      <SectionTitle hint={t("team.inviteHint")}>{t("team.invite")}</SectionTitle>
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
          <Button type="submit" variant="primary" disabled={busy} icon={<LinkIcon className="size-4" />}>
            {t("team.createLink")}
          </Button>
        </div>
      </form>
      {created && (
        <div className="mt-4 flex flex-col gap-2 rounded-xl border border-brand/30 bg-brand-50 p-4 motion-safe:animate-fade-up">
          <p className="text-sm font-semibold text-brand-900">{t("team.linkTitle")}</p>
          <p className="text-xs text-ink-600">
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
            className={cx(inputClass(), "font-mono text-xs")}
          />
          <div className="flex items-center gap-2">
            <Button
              icon={<CopyIcon className="size-4" />}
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
            {copied && <SavedNote>{t("team.copied")}</SavedNote>}
          </div>
        </div>
      )}
    </Card>
  );
}
