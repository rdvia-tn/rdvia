import { MIN_PASSWORD_LENGTH, type OperatorUserView } from "@rdvia/shared";
import { useEffect, useRef, useState, type ReactNode, type SyntheticEvent } from "react";
import { useTranslation } from "react-i18next";
import { useSecureAction } from "../account/confirm";
import type { ConfirmOptions } from "../components/confirm";
import { Alert, Button, TextField } from "../components/ui";
import { run } from "../lib/api";
import { emailPasswordReset } from "./passwordReset";

/**
 * Super admins: what they can do to one account (ADR-0023). Give or take away the super admin role, block or unblock
 * its sign-in, send it a password reset link or set a new password, delete it. Each button opens one popup that says what will happen and asks for the super admin's
 * password (or Google) again. The server refuses the super admin's own account, and blocking or deleting another super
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
  const [done, setDone] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const passwordField = useRef<HTMLDivElement>(null);
  const { ask, dialog, busy } = useSecureAction();
  const panel = useRef<HTMLDivElement>(null);
  const email = user.email ?? user.name ?? user.uid;
  const ownsBusiness = user.memberships.some((m) => m.role === "owner");
  const deleteBlockedBy = user.operator
    ? t("support.manage.adminFirst")
    : ownsBusiness
      ? t("support.manage.deleteOwner")
      : null;

  // A button that did its job can disappear (unblocking a super admin): keep keyboard focus in the panel (WCAG 2.4.3).
  useEffect(() => {
    if (!busy && document.activeElement === document.body) panel.current?.focus();
  }, [busy, done]);

  /**
   * Every action asks for the super admin's password (or Google) again, as the server does (ADR-0023): a session left
   * open must not give away the super admin role or lock someone out.
   */
  function change(question: ConfirmOptions, fn: () => Promise<void>, doneText: string) {
    setDone(null);
    ask(question, async () => {
      await fn();
      setDone(doneText);
    });
  }

  function setAdmin(admin: boolean) {
    change(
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
    change(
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

  function sendReset() {
    change(
      { title: t("support.manage.sendReset"), message: t("support.manage.sendResetConfirm", { email }) },
      async () => {
        const { email: address } = await run({ type: "operator.sendPasswordReset", uid: user.uid });
        await emailPasswordReset(address);
      },
      t("support.manage.resetSent", { email }),
    );
  }

  function setPassword(e: SyntheticEvent) {
    e.preventDefault();
    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      setPasswordError(t("auth.errors.weakPassword"));
      passwordField.current?.querySelector("input")?.focus();
      return;
    }
    const password = newPassword;
    change(
      { title: t("support.manage.setPassword"), message: t("support.manage.setPasswordConfirm", { email }) },
      async () => {
        // The password stays in the field, so the super admin can read it out or copy it without a typo.
        await run({ type: "operator.setPassword", uid: user.uid, password });
      },
      t("support.manage.passwordSet", { email }),
    );
  }

  function remove() {
    ask(
      { title: t("support.manage.deleteButton"), message: t("support.manage.deleteConfirm", { email }), danger: true },
      async () => {
        await run({ type: "operator.deleteAccount", uid: user.uid });
        onDeleted();
      },
    );
  }

  return (
    <div
      ref={panel}
      tabIndex={-1}
      className="flex flex-col gap-4 rounded-xl border border-ink-200 bg-ink-50/60 p-4 outline-none motion-safe:animate-fade-up"
    >
      {dialog}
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

      <Action
        title={t("support.manage.passwordTitle")}
        hint={t(
          user.operator
            ? "support.manage.adminFirst"
            : user.email
              ? "support.manage.passwordHint"
              : "support.manage.noEmailHint",
        )}
      >
        {!user.operator && user.email && (
          <Button size="sm" variant="secondary" disabled={busy} onClick={sendReset}>
            {t("support.manage.sendReset")}
          </Button>
        )}
      </Action>
      {!user.operator && user.email && (
        <form noValidate onSubmit={setPassword} className="flex flex-wrap items-start gap-3">
          <div ref={passwordField} className="min-w-0 flex-1 basis-60">
            <TextField
              label={t("support.manage.newPassword")}
              hint={t("support.manage.newPasswordHint", { min: MIN_PASSWORD_LENGTH })}
              // Shown as typed: it is chosen for someone else, and a typo nobody can see would lock them out.
              type="text"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              dir="ltr"
              name="new-password"
              readOnly={busy}
              error={passwordError}
              value={newPassword}
              onChange={(e) => {
                setNewPassword(e.target.value);
                setPasswordError(null);
              }}
            />
          </div>
          <Button type="submit" size="sm" variant="secondary" disabled={busy} className="sm:mt-7">
            {t("support.manage.setPassword")}
          </Button>
        </form>
      )}

      <div className="flex flex-col gap-3 border-t border-ink-200 pt-4">
        <div>
          <p className="text-sm font-medium text-red-700">{t("support.manage.deleteTitle")}</p>
          <p className="text-sm text-ink-500">{deleteBlockedBy ?? t("support.manage.deleteHint")}</p>
        </div>
        {!deleteBlockedBy && (
          <div>
            <Button size="sm" variant="danger" disabled={busy} onClick={remove}>
              {t("support.manage.deleteButton")}
            </Button>
          </div>
        )}
      </div>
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
