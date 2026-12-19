import { COLLECTIONS, type MemberRecord } from "@rdvia/shared";
import { collection, orderBy, query, type Timestamp } from "firebase/firestore";
import { useMemo, useState, type ReactNode, type SyntheticEvent } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { useAuth } from "../auth/AuthProvider";
import { useBusiness } from "../business/BusinessProvider";
import { useConfirm } from "../components/confirm";
import { RefreshIcon, StoreIcon, TrashIcon } from "../components/icons";
import { Alert, Button, Card, PageHeader, SelectField, Spinner, TextField, cx } from "../components/ui";
import { run } from "../lib/api";
import { services as firebaseServices } from "../lib/firebase";
import { useLiveQuery } from "../lib/live";
import { ErrorAlert, PasswordField, useConfirmedAction } from "./confirm";
import { nameMatches } from "./logic";

/**
 * Account page (every member): delete my account; for the owner, transfer or delete the business (ADR-0014). Each
 * action asks for the password again: the server only accepts a sign-in from the last few minutes. An account
 * created with Google has no password and signs in with Google again instead (ADR-0017).
 *
 * A super admin working in a business they opened (ADR-0023) transfers or deletes it like its owner; their own
 * account is not this business's concern, so deleting it stays on their own dashboard.
 */
export function AccountPage() {
  const { t } = useTranslation();
  const { state } = useAuth();
  const { businessId, business, role, support } = useBusiness();
  const email = state.status === "signedIn" ? state.user.email : null;
  const managesBusiness = Boolean(businessId && business && role === "owner");

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5">
      <PageHeader title={t("account.title")} description={email ? t("account.signedInAs", { email }) : undefined} />
      {support && business && <Alert tone="info">{t("account.supportIntro", { business: business.name })}</Alert>}
      {managesBusiness && businessId && business && (
        <>
          <TransferCard businessId={businessId} businessName={business.name} />
          <DeleteBusinessCard businessId={businessId} businessName={business.name} />
        </>
      )}
      {!support && <DeleteAccountCard ownsBusiness={managesBusiness} />}
    </div>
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
  const { refreshRoles, state } = useAuth();
  const { support } = useBusiness();
  const { db } = firebaseServices();
  const membersQuery = useMemo(
    () => query(collection(db, COLLECTIONS.businesses, businessId, COLLECTIONS.members), orderBy("createdAt")),
    [db, businessId],
  );
  const members = useLiveQuery<MemberRecord<Timestamp>>(membersQuery);
  // On the owner's behalf, never to the super admin themselves (ADR-0023; the server refuses it too).
  const me = state.status === "signedIn" ? state.user.uid : null;
  const staff = (members.data ?? []).filter((m) => m.role === "staff" && !(support && m.id === me));
  const [uid, setUid] = useState("");
  const [password, setPassword] = useState("");
  const [handedTo, setHandedTo] = useState<string | null>(null);
  const { busy, error, act, needsPassword } = useConfirmedAction();
  const { confirm, dialog } = useConfirm();
  const target = staff.find((m) => m.id === uid);

  async function submit(e: SyntheticEvent) {
    e.preventDefault();
    if (!target) return;
    const sure = await confirm({
      title: t("account.transferButton"),
      message: t(support ? "account.transferConfirmSupport" : "account.transferConfirm", {
        email: target.email ?? target.id,
        business: businessName,
      }),
      danger: true,
    });
    if (!sure) return;
    setHandedTo(null);
    await act(password, async () => {
      await run({ type: "business.transferOwnership", businessId, uid: target.id });
      if (support) {
        // The super admin stays: say it worked. The list of staff updates by itself.
        setHandedTo(target.email ?? target.id);
        setUid("");
        setPassword("");
      } else {
        await refreshRoles(); // now staff: owner pages disappear
      }
    });
  }

  return (
    <ActionCard
      icon={<RefreshIcon className="size-5" />}
      title={t("account.transferTitle")}
      intro={t(support ? "account.transferIntroSupport" : "account.transferIntro")}
    >
      {members.data === undefined ? (
        <Spinner />
      ) : staff.length === 0 ? (
        <Alert tone="info">{t("account.transferNone")}</Alert>
      ) : (
        <form className="flex flex-col gap-3" onSubmit={(e) => void submit(e)}>
          {dialog}
          <ErrorAlert error={error} />
          {handedTo && (
            <Alert tone="success">{t("account.transferred", { email: handedTo, business: businessName })}</Alert>
          )}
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
    </ActionCard>
  );
}

function DeleteBusinessCard({ businessId, businessName }: { businessId: string; businessName: string }) {
  const { t } = useTranslation();
  const { refreshRoles } = useAuth();
  const { support, leaveSupport } = useBusiness();
  const navigate = useNavigate();
  const [typed, setTyped] = useState("");
  const [password, setPassword] = useState("");
  const { busy, error, act, needsPassword } = useConfirmedAction();
  const { confirm, dialog } = useConfirm();

  async function submit(e: SyntheticEvent) {
    e.preventDefault();
    const sure = await confirm({
      title: t("account.deleteBusinessButton"),
      message: t("account.deleteBusinessIntro", { business: businessName }),
      danger: true,
    });
    if (!sure) return;
    await act(password, async () => {
      await run({ type: "business.delete", businessId, confirmName: typed });
      if (support) {
        // Back to the Super admin page, which says the business was deleted.
        leaveSupport({ name: businessName, reason: "deleted", expiresAt: Date.now() });
        void navigate("/operator");
      } else {
        await refreshRoles(); // no business left: the app goes back to onboarding
      }
    });
  }

  return (
    <ActionCard
      danger
      icon={<StoreIcon className="size-5" />}
      title={t("account.deleteBusinessTitle")}
      intro={t("account.deleteBusinessIntro", { business: businessName })}
    >
      <form className="flex flex-col gap-3" onSubmit={(e) => void submit(e)}>
        {dialog}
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
  const { confirm, dialog } = useConfirm();

  async function submit(e: SyntheticEvent) {
    e.preventDefault();
    const sure = await confirm({
      title: t("account.deleteAccountButton"),
      message: t("account.deleteAccountConfirm"),
      danger: true,
    });
    if (!sure) return;
    await act(password, async () => {
      await run({ type: "account.delete" });
      window.alert(t("account.deleted"));
      await signOut(); // the user no longer exists; clear the local session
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
        <form className="flex flex-col gap-3" onSubmit={(e) => void submit(e)}>
          {dialog}
          <ErrorAlert error={error} />
          <PasswordField value={password} onChange={setPassword} />
          <div>
            <Button type="submit" variant="danger" disabled={busy || (needsPassword && !password)}>
              {t("account.deleteAccountButton")}
            </Button>
          </div>
        </form>
      )}
    </ActionCard>
  );
}
