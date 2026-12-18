import { COLLECTIONS, type MemberRecord } from "@rdvia/shared";
import { collection, orderBy, query, type Timestamp } from "firebase/firestore";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode, type SyntheticEvent } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../auth/AuthProvider";
import { useBusiness } from "../business/BusinessProvider";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { RefreshIcon, StoreIcon, TrashIcon } from "../components/icons";
import { Alert, Button, Card, Modal, PageHeader, SelectField, Spinner, TextField, cx } from "../components/ui";
import { describeError, run, type ShownError } from "../lib/api";
import { services as firebaseServices } from "../lib/firebase";
import { useLiveQuery } from "../lib/live";
import { confirmFailure, hasPassword, nameMatches } from "./logic";

type Shown = ShownError | NonNullable<ReturnType<typeof confirmFailure>>;

/**
 * Account page (every member): delete my account; for the owner, transfer or delete the business (ADR-0014). Each
 * action asks for the password again: the server only accepts a sign-in from the last few minutes. An account
 * created with Google has no password and signs in with Google again instead (ADR-0017).
 */
export function AccountPage() {
  const { t } = useTranslation();
  const { state } = useAuth();
  const { businessId, business, role } = useBusiness();
  const email = state.status === "signedIn" ? state.user.email : null;
  const isOwner = Boolean(businessId && business && role === "owner");

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5">
      <PageHeader title={t("account.title")} description={email ? t("account.signedInAs", { email }) : undefined} />
      {isOwner && businessId && business && (
        <>
          <TransferCard businessId={businessId} businessName={business.name} />
          <DeleteBusinessCard businessId={businessId} businessName={business.name} />
        </>
      )}
      <DeleteAccountCard ownsBusiness={isOwner} />
    </div>
  );
}

/** True when the signed-in account has a password to ask for; otherwise the confirmation goes through Google. */
function useNeedsPassword(): boolean {
  const { state } = useAuth();
  return state.status === "signedIn" && hasPassword(state.user);
}

/** Confirm the password (or with Google), run the action, and turn failures into a message. */
function useConfirmedAction() {
  const { confirmPassword, confirmWithGoogle } = useAuth();
  const needsPassword = useNeedsPassword();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Shown | null>(null);
  async function act(password: string, fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      if (needsPassword) await confirmPassword(password);
      else if (!(await confirmWithGoogle())) return; // Google window closed: nothing is done
      await fn();
    } catch (err) {
      setError(confirmFailure(err) ?? describeError(err));
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, act, needsPassword };
}

function ErrorAlert({ error }: { error: Shown | null }) {
  const { t } = useTranslation();
  const { state } = useAuth();
  if (!error) return null;
  if (error === "wrongPassword") return <Alert>{t("account.wrongPassword")}</Alert>;
  if (error === "popupBlocked") return <Alert>{t("auth.errors.popupBlocked")}</Alert>;
  if (error === "wrongGoogleAccount") {
    const email = state.status === "signedIn" ? (state.user.email ?? "") : "";
    return <Alert>{t("account.wrongGoogleAccount", { email })}</Alert>;
  }
  return <Alert reference={error.ref}>{t(error.key)}</Alert>;
}

function PasswordField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { t } = useTranslation();
  const needsPassword = useNeedsPassword();
  if (!needsPassword) return <p className="text-sm text-ink-500">{t("account.googleConfirm")}</p>;
  return (
    <TextField
      label={t("account.password")}
      hint={t("account.passwordHint")}
      type="password"
      autoComplete="current-password"
      required
      value={value}
      onChange={(e) => {
        onChange(e.target.value);
      }}
    />
  );
}

function ActionCard({
  icon,
  title,
  intro,
  danger = false,
  children,
}: {
  icon: ReactNode;
  title: string;
  intro: ReactNode;
  danger?: boolean;
  children: ReactNode;
}) {
  return (
    <Card tone={danger ? "danger" : "default"}>
      <div className="mb-4 flex items-start gap-3">
        <span
          aria-hidden
          className={cx(
            "grid size-10 shrink-0 place-items-center rounded-xl",
            danger ? "bg-red-50 text-red-600" : "bg-brand-50 text-brand",
          )}
        >
          {icon}
        </span>
        <div className="min-w-0">
          <h2 className="text-base font-medium text-ink-900">{title}</h2>
          <p className="mt-0.5 text-sm text-ink-500">{intro}</p>
        </div>
      </div>
      {children}
    </Card>
  );
}

function TransferCard({ businessId, businessName }: { businessId: string; businessName: string }) {
  const { t } = useTranslation();
  const { refreshRoles } = useAuth();
  const { db } = firebaseServices();
  const membersQuery = useMemo(
    () => query(collection(db, COLLECTIONS.businesses, businessId, COLLECTIONS.members), orderBy("createdAt")),
    [db, businessId],
  );
  const members = useLiveQuery<MemberRecord<Timestamp>>(membersQuery);
  const staff = (members.data ?? []).filter((m) => m.role === "staff");
  const [uid, setUid] = useState("");
  const [password, setPassword] = useState("");
  const { busy, error, act, needsPassword } = useConfirmedAction();
  const target = staff.find((m) => m.id === uid);
  const [confirming, setConfirming] = useState(false);

  function submit(e: SyntheticEvent) {
    e.preventDefault();
    if (target) setConfirming(true);
  }

  function transfer() {
    setConfirming(false);
    if (!target) return;
    void act(password, async () => {
      await run({ type: "business.transferOwnership", businessId, uid: target.id });
      await refreshRoles(); // now staff: owner pages disappear
    });
  }

  return (
    <ActionCard
      icon={<RefreshIcon className="size-5" />}
      title={t("account.transferTitle")}
      intro={t("account.transferIntro")}
    >
      {members.data === undefined ? (
        <Spinner />
      ) : staff.length === 0 ? (
        <Alert tone="info">{t("account.transferNone")}</Alert>
      ) : (
        <form className="flex flex-col gap-3" onSubmit={submit}>
          <ErrorAlert error={error} />
          <SelectField
            label={t("account.transferTo")}
            required
            value={uid}
            onChange={(e) => {
              setUid(e.target.value);
            }}
          >
            <option value="" />
            {staff.map((m) => (
              <option key={m.id} value={m.id}>
                {m.email ?? t("team.noEmail")}
              </option>
            ))}
          </SelectField>
          <PasswordField value={password} onChange={setPassword} />
          <div>
            <Button type="submit" variant="primary" disabled={busy || !target || (needsPassword && !password)}>
              {t("account.transferButton")}
            </Button>
          </div>
        </form>
      )}
      {confirming && target && (
        <ConfirmDialog
          title={t("account.transferTitle")}
          message={t("account.transferConfirm", { email: target.email ?? target.id, business: businessName })}
          confirmLabel={t("account.transferButton")}
          onConfirm={transfer}
          onCancel={() => {
            setConfirming(false);
          }}
        />
      )}
    </ActionCard>
  );
}

function DeleteBusinessCard({ businessId, businessName }: { businessId: string; businessName: string }) {
  const { t } = useTranslation();
  const { refreshRoles } = useAuth();
  const [typed, setTyped] = useState("");
  const [password, setPassword] = useState("");
  const { busy, error, act, needsPassword } = useConfirmedAction();

  function submit(e: SyntheticEvent) {
    e.preventDefault();
    void act(password, async () => {
      await run({ type: "business.delete", businessId, confirmName: typed });
      await refreshRoles(); // no business left: the app goes back to onboarding
    });
  }

  return (
    <ActionCard
      danger
      icon={<StoreIcon className="size-5" />}
      title={t("account.deleteBusinessTitle")}
      intro={t("account.deleteBusinessIntro", { business: businessName })}
    >
      <form className="flex flex-col gap-3" onSubmit={submit}>
        <ErrorAlert error={error} />
        <TextField
          label={t("account.deleteBusinessName")}
          hint={businessName}
          autoComplete="off"
          required
          value={typed}
          onChange={(e) => {
            setTyped(e.target.value);
          }}
        />
        <PasswordField value={password} onChange={setPassword} />
        <div>
          <Button
            type="submit"
            variant="danger"
            disabled={busy || (needsPassword && !password) || !nameMatches(typed, businessName)}
          >
            {t("account.deleteBusinessButton")}
          </Button>
        </div>
      </form>
    </ActionCard>
  );
}

function DeleteAccountCard({ ownsBusiness }: { ownsBusiness: boolean }) {
  const { t } = useTranslation();
  const { signOut } = useAuth();
  const [password, setPassword] = useState("");
  const { busy, error, act, needsPassword } = useConfirmedAction();
  const [confirming, setConfirming] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const noticeId = useId();
  // The account no longer exists but the sign-in token stays valid for up to an hour: sign out once, whether the user
  // closes the notice or leaves the page (Back, a link) without closing it.
  const signedOut = useRef(false);
  const leave = useCallback(() => {
    if (signedOut.current) return;
    signedOut.current = true;
    void signOut();
  }, [signOut]);
  useEffect(() => (deleted ? leave : undefined), [deleted, leave]);

  function submit(e: SyntheticEvent) {
    e.preventDefault();
    setConfirming(true);
  }

  function deleteAccount() {
    setConfirming(false);
    void act(password, async () => {
      await run({ type: "account.delete" });
      setDeleted(true); // the notice below signs out when it is closed: the user no longer exists
    });
  }

  return (
    <ActionCard
      danger
      icon={<TrashIcon className="size-5" />}
      title={t("account.deleteAccountTitle")}
      intro={t("account.deleteAccountIntro")}
    >
      {ownsBusiness ? (
        <Alert tone="info">{t("account.deleteAccountOwner")}</Alert>
      ) : (
        <form className="flex flex-col gap-3" onSubmit={submit}>
          <ErrorAlert error={error} />
          <PasswordField value={password} onChange={setPassword} />
          <div>
            <Button type="submit" variant="danger" disabled={busy || (needsPassword && !password)}>
              {t("account.deleteAccountButton")}
            </Button>
          </div>
        </form>
      )}
      {confirming && (
        <ConfirmDialog
          title={t("account.deleteAccountTitle")}
          message={t("account.deleteAccountConfirm")}
          confirmLabel={t("account.deleteAccountButton")}
          danger
          onConfirm={deleteAccount}
          onCancel={() => {
            setConfirming(false);
          }}
        />
      )}
      {deleted && (
        <Modal title={t("account.deletedTitle")} onClose={leave} describedBy={noticeId}>
          <div className="flex flex-col gap-4">
            <p id={noticeId} className="text-sm">
              {t("account.deleted")}
            </p>
            <div className="flex justify-end">
              <Button variant="primary" onClick={leave}>
                {t("nav.signOut")}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </ActionCard>
  );
}
