import { COLLECTIONS, type MemberRecord } from "@rdvia/shared";
import { collection, orderBy, query, type Timestamp } from "firebase/firestore";
import { useMemo, useState, type ReactNode, type SyntheticEvent } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../auth/AuthProvider";
import { useBusiness } from "../business/BusinessProvider";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Alert, Button, Card, Modal, SelectField, Spinner, TextField } from "../components/ui";
import { describeError, run, type ShownError } from "../lib/api";
import { services as firebaseServices } from "../lib/firebase";
import { useLiveQuery } from "../lib/live";
import { isWrongPassword, nameMatches } from "./logic";

type Shown = ShownError | "wrongPassword";

/**
 * Account page (every member): delete my account; for the owner, transfer or delete the business (ADR-0014). Each
 * action asks for the password again: the server only accepts a sign-in from the last few minutes.
 */
export function AccountPage() {
  const { t } = useTranslation();
  const { state } = useAuth();
  const { businessId, business, role } = useBusiness();
  const email = state.status === "signedIn" ? state.user.email : null;
  const isOwner = Boolean(businessId && business && role === "owner");

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <h1 className="text-2xl font-semibold">{t("account.title")}</h1>
      {email && <p className="text-sm text-slate-600">{t("account.signedInAs", { email })}</p>}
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

/** Confirm the password, run the action, and turn failures into a message. */
function useConfirmedAction() {
  const { confirmPassword } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Shown | null>(null);
  async function act(password: string, fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await confirmPassword(password);
      await fn();
    } catch (err) {
      setError(isWrongPassword(err) ? "wrongPassword" : describeError(err));
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, act };
}

function ErrorAlert({ error }: { error: Shown | null }) {
  const { t } = useTranslation();
  if (!error) return null;
  if (error === "wrongPassword") return <Alert>{t("account.wrongPassword")}</Alert>;
  return <Alert reference={error.ref}>{t(error.key)}</Alert>;
}

function PasswordField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { t } = useTranslation();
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

function ActionCard({ title, intro, children }: { title: string; intro: ReactNode; children: ReactNode }) {
  return (
    <Card>
      <h2 className="mb-1 font-semibold">{title}</h2>
      <p className="mb-4 text-sm text-slate-600">{intro}</p>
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
  const { busy, error, act } = useConfirmedAction();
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
    <ActionCard title={t("account.transferTitle")} intro={t("account.transferIntro")}>
      {members.data === undefined ? (
        <Spinner />
      ) : staff.length === 0 ? (
        <p className="text-sm text-slate-600">{t("account.transferNone")}</p>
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
            <Button type="submit" variant="primary" disabled={busy || !target || !password}>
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
  const { busy, error, act } = useConfirmedAction();

  function submit(e: SyntheticEvent) {
    e.preventDefault();
    void act(password, async () => {
      await run({ type: "business.delete", businessId, confirmName: typed });
      await refreshRoles(); // no business left: the app goes back to onboarding
    });
  }

  return (
    <ActionCard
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
          <Button type="submit" variant="danger" disabled={busy || !password || !nameMatches(typed, businessName)}>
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
  const { busy, error, act } = useConfirmedAction();
  const [confirming, setConfirming] = useState(false);
  const [deleted, setDeleted] = useState(false);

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
    <ActionCard title={t("account.deleteAccountTitle")} intro={t("account.deleteAccountIntro")}>
      {ownsBusiness ? (
        <p className="text-sm font-medium text-slate-800">{t("account.deleteAccountOwner")}</p>
      ) : (
        <form className="flex flex-col gap-3" onSubmit={submit}>
          <ErrorAlert error={error} />
          <PasswordField value={password} onChange={setPassword} />
          <div>
            <Button type="submit" variant="danger" disabled={busy || !password}>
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
        <Modal title={t("account.deleteAccountTitle")} onClose={() => void signOut()}>
          <div className="flex flex-col gap-4">
            <p role="status" className="text-sm">
              {t("account.deleted")}
            </p>
            <div className="flex justify-end">
              <Button variant="primary" onClick={() => void signOut()}>
                {t("common.close")}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </ActionCard>
  );
}
