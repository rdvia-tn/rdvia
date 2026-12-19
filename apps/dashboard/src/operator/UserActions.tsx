import type { OperatorUserView } from "@rdvia/shared";
import { useEffect, useRef, useState, type ReactNode, type SyntheticEvent } from "react";
import { useTranslation } from "react-i18next";
import { ErrorAlert, PasswordField, useConfirmedAction } from "../account/confirm";
import { Alert, Button } from "../components/ui";
import { run } from "../lib/api";

/**
 * Super admins: what they can do to one account (ADR-0023). Give or take away the super admin role, block or unblock
 * its sign-in, delete it, each after the super admin's password (or Google) again. The server refuses the super
 * admin's own account, and blocking or deleting another super admin: the panel says so instead of offering the button.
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
  const [password, setPassword] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const { busy, error, act, needsPassword } = useConfirmedAction();
  const panel = useRef<HTMLDivElement>(null);
  const email = user.email ?? user.name ?? user.uid;
  const ownsBusiness = user.memberships.some((m) => m.role === "owner");
  const deleteBlockedBy = user.operator
    ? t("support.manage.adminFirst")
    : ownsBusiness
      ? t("support.manage.deleteOwner")
      : null;
  const off = busy || (needsPassword && !password);

  // A button that did its job can disappear (unblocking a super admin): keep keyboard focus in the panel (WCAG 2.4.3).
  useEffect(() => {
    if (!busy && document.activeElement === document.body) panel.current?.focus();
  }, [busy, done]);

  /**
   * Every action asks for the super admin's password (or Google) again, as the server does (ADR-0023): a session left
   * open must not give away the super admin role or lock someone out. `confirmText` null: nothing to ask first.
   */
  function change(confirmText: string | null, fn: () => Promise<void>, doneText: string) {
    if (confirmText !== null && !window.confirm(confirmText)) return;
    setDone(null);
    void act(password, async () => {
      await fn();
      setPassword("");
      setDone(doneText);
    });
  }

  function setAdmin(admin: boolean) {
    change(
      t(admin ? "support.manage.makeAdminConfirm" : "support.manage.removeAdminConfirm", { email }),
      async () => {
        await run({ type: "operator.setPlatformAdmin", uid: user.uid, admin });
        onChanged({ ...user, operator: admin });
      },
      t(admin ? "support.manage.adminGiven" : "support.manage.adminRemoved", { email }),
    );
  }

  function setBlocked(disabled: boolean) {
    change(
      disabled ? t("support.manage.blockConfirm", { email }) : null,
      async () => {
        await run({ type: "operator.setAccountDisabled", uid: user.uid, disabled });
        onChanged({ ...user, disabled });
      },
      t(disabled ? "support.manage.blocked" : "support.manage.unblocked", { email }),
    );
  }

  function remove(e: SyntheticEvent) {
    e.preventDefault();
    if (!window.confirm(t("support.manage.deleteConfirm", { email }))) return;
    void act(password, async () => {
      await run({ type: "operator.deleteAccount", uid: user.uid });
      onDeleted();
    });
  }

  return (
    <div
      ref={panel}
      tabIndex={-1}
      className="flex flex-col gap-4 rounded-lg border border-ink-200 bg-ink-50/60 p-4 outline-none"
    >
      <ErrorAlert error={error} />
      {done && <Alert tone="success">{done}</Alert>}
      <PasswordField value={password} onChange={setPassword} />

      <Action title={t("support.manage.adminTitle")} hint={t("support.manage.adminHint")}>
        <Button
          size="sm"
          variant={user.operator ? "secondary" : "primary"}
          disabled={off}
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
            disabled={off}
            onClick={() => {
              setBlocked(!user.disabled);
            }}
          >
            {t(user.disabled ? "support.manage.unblock" : "support.manage.block")}
          </Button>
        )}
      </Action>

      <form className="flex flex-col gap-3 border-t border-ink-200 pt-4" onSubmit={remove}>
        <div>
          <p className="text-sm font-medium text-red-700">{t("support.manage.deleteTitle")}</p>
          <p className="text-sm text-ink-500">{deleteBlockedBy ?? t("support.manage.deleteHint")}</p>
        </div>
        {!deleteBlockedBy && (
          <div>
            <Button size="sm" type="submit" variant="danger" disabled={off}>
              {t("support.manage.deleteButton")}
            </Button>
          </div>
        )}
      </form>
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
