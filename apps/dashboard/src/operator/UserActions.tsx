import type { OperatorUserView } from "@rdvia/shared";
import { useEffect, useRef, useState, type ReactNode, type SyntheticEvent } from "react";
import { useTranslation } from "react-i18next";
import { ErrorAlert, PasswordField, useConfirmedAction } from "../account/confirm";
import { useConfirm, type ConfirmOptions } from "../components/confirm";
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
  const { confirm, dialog } = useConfirm();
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
   * open must not give away the super admin role or lock someone out. A popup says what will happen first.
   */
  async function change(question: ConfirmOptions, fn: () => Promise<void>, doneText: string) {
    if (!(await confirm(question))) return;
    setDone(null);
    void act(password, async () => {
      await fn();
      setPassword("");
      setDone(doneText);
    });
  }

  function setAdmin(admin: boolean) {
    void change(
      {
        title: t(admin ? "support.manage.makeAdmin" : "support.manage.removeAdmin"),
        message: t(admin ? "support.manage.makeAdminConfirm" : "support.manage.removeAdminConfirm", { email }),
        danger: !admin,
      },
      async () => {
        await run({ type: "operator.setPlatformAdmin", uid: user.uid, admin });
        onChanged({ ...user, operator: admin });
      },
      t(admin ? "support.manage.adminGiven" : "support.manage.adminRemoved", { email }),
    );
  }

  function setBlocked(disabled: boolean) {
    void change(
      {
        title: t(disabled ? "support.manage.block" : "support.manage.unblock"),
        message: t(disabled ? "support.manage.blockConfirm" : "support.manage.unblockConfirm", { email }),
        danger: disabled,
      },
      async () => {
        await run({ type: "operator.setAccountDisabled", uid: user.uid, disabled });
        onChanged({ ...user, disabled });
      },
      t(disabled ? "support.manage.blocked" : "support.manage.unblocked", { email }),
    );
  }

  async function remove(e: SyntheticEvent) {
    e.preventDefault();
    const sure = await confirm({
      title: t("support.manage.deleteButton"),
      message: t("support.manage.deleteConfirm", { email }),
      danger: true,
    });
    if (!sure) return;
    await act(password, async () => {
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
      {dialog}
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

      <form className="flex flex-col gap-3 border-t border-ink-200 pt-4" onSubmit={(e) => void remove(e)}>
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
