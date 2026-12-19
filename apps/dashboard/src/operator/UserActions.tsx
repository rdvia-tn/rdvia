import type { OperatorUserView } from "@rdvia/shared";
import { useState, type ReactNode, type SyntheticEvent } from "react";
import { useTranslation } from "react-i18next";
import { ErrorAlert, PasswordField, useConfirmedAction } from "../account/confirm";
import { Alert, Button } from "../components/ui";
import { describeError, run, type ShownError } from "../lib/api";

/**
 * Super admins: what they can do to one account (ADR-0023). Give or take away the super admin role, block or unblock
 * its sign-in, delete it. The server refuses the super admin's own account, and blocking or deleting another super
 * admin: the panel says so instead of offering the button.
 */
export function UserActions({
  user,
  onChanged,
  onDeleted,
}: {
  user: OperatorUserView;
  onChanged: (user: OperatorUserView) => void;
  onDeleted: () => void;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ShownError | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const email = user.email ?? user.name ?? user.uid;
  const ownsBusiness = user.memberships.some((m) => m.role === "owner");

  /** `confirmText` null: nothing to confirm (unblocking gives nothing away). */
  async function change(confirmText: string | null, fn: () => Promise<OperatorUserView>, doneText: string) {
    if (confirmText !== null && !window.confirm(confirmText)) return;
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      onChanged(await fn());
      setDone(doneText);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  function setAdmin(admin: boolean) {
    void change(
      t(admin ? "support.manage.makeAdminConfirm" : "support.manage.removeAdminConfirm", { email }),
      async () => {
        await run({ type: "operator.setPlatformAdmin", uid: user.uid, admin });
        return { ...user, operator: admin };
      },
      t(admin ? "support.manage.adminGiven" : "support.manage.adminRemoved", { email }),
    );
  }

  function setBlocked(disabled: boolean) {
    void change(
      disabled ? t("support.manage.blockConfirm", { email }) : null,
      async () => {
        await run({ type: "operator.setAccountDisabled", uid: user.uid, disabled });
        return { ...user, disabled };
      },
      t(disabled ? "support.manage.blocked" : "support.manage.unblocked", { email }),
    );
  }

  return (
    <div className="flex flex-col gap-4 rounded-lg border border-ink-200 bg-ink-50/60 p-4">
      {error && <Alert reference={error.ref}>{t(error.key)}</Alert>}
      {done && <Alert tone="success">{done}</Alert>}

      <Action title={t("support.manage.adminTitle")} hint={t("support.manage.adminHint")}>
        <Button
          size="sm"
          variant={user.operator ? "secondary" : "primary"}
          disabled={busy}
          onClick={() => {
            setAdmin(!user.operator);
          }}
        >
          {t(user.operator ? "support.manage.removeAdmin" : "support.manage.makeAdmin")}
        </Button>
      </Action>

      <Action
        title={t("support.manage.signInTitle")}
        hint={t(
          user.disabled
            ? "support.manage.blockedHint"
            : user.operator
              ? "support.manage.adminFirst"
              : "support.manage.blockHint",
        )}
      >
        {(user.disabled || !user.operator) && (
          <Button
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() => {
              setBlocked(!user.disabled);
            }}
          >
            {t(user.disabled ? "support.manage.unblock" : "support.manage.block")}
          </Button>
        )}
      </Action>

      <DeleteAccount user={user} email={email} ownsBusiness={ownsBusiness} onDeleted={onDeleted} />
    </div>
  );
}

function Action({ title, hint, children }: { title: string; hint: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0 flex-1 basis-60">
        <p className="text-sm font-medium text-ink-900">{title}</p>
        <p className="text-sm text-ink-500">{hint}</p>
      </div>
      {children}
    </div>
  );
}

/** Deleting asks for the super admin's password (or Google) again, like every deletion (ADR-0014). */
function DeleteAccount({
  user,
  email,
  ownsBusiness,
  onDeleted,
}: {
  user: OperatorUserView;
  email: string;
  ownsBusiness: boolean;
  onDeleted: () => void;
}) {
  const { t } = useTranslation();
  const [password, setPassword] = useState("");
  const { busy, error, act, needsPassword } = useConfirmedAction();
  const blockedBy = user.operator
    ? t("support.manage.adminFirst")
    : ownsBusiness
      ? t("support.manage.deleteOwner")
      : null;

  function submit(e: SyntheticEvent) {
    e.preventDefault();
    if (!window.confirm(t("support.manage.deleteConfirm", { email }))) return;
    void act(password, async () => {
      await run({ type: "operator.deleteAccount", uid: user.uid });
      onDeleted();
    });
  }

  return (
    <div className="flex flex-col gap-3 border-t border-ink-200 pt-4">
      <div>
        <p className="text-sm font-medium text-red-700">{t("support.manage.deleteTitle")}</p>
        <p className="text-sm text-ink-500">{blockedBy ?? t("support.manage.deleteHint")}</p>
      </div>
      {!blockedBy && (
        <form className="flex flex-col gap-3" onSubmit={submit}>
          <ErrorAlert error={error} />
          <PasswordField value={password} onChange={setPassword} />
          <div>
            <Button size="sm" type="submit" variant="danger" disabled={busy || (needsPassword && !password)}>
              {t("support.manage.deleteButton")}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
