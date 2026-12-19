import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../auth/AuthProvider";
import { ConfirmDialog, type ConfirmOptions } from "../components/confirm";
import { Alert, TextField } from "../components/ui";
import { describeError, type ShownError } from "../lib/api";
import { confirmFailure, hasPassword } from "./logic";

// Confirming a protected action (ADR-0014): the server only accepts a sign-in from the last few minutes, so the
// password is asked again, or for an account created with Google, a Google sign-in (ADR-0017). Used by the Account
// page and by the super admins' users list (ADR-0023).

export type Shown = ShownError | NonNullable<ReturnType<typeof confirmFailure>>;

/** True when the signed-in account has a password to ask for; otherwise the confirmation goes through Google. */
export function useNeedsPassword(): boolean {
  const { state } = useAuth();
  return state.status === "signedIn" && hasPassword(state.user);
}

interface Asking {
  options: ConfirmOptions;
  action: () => Promise<void>;
}

/**
 * One popup for a protected action: it says what will happen, asks for the password (or says Google will ask), then
 * runs the action. A wrong password or a failure stays in the popup so the person can try again; it closes once the
 * action is done. `ask(options, action)` opens it; render `dialog` once in the component.
 */
export function useSecureAction(): {
  ask: (options: ConfirmOptions, action: () => Promise<void>) => void;
  dialog: ReactNode;
  busy: boolean;
} {
  const { t } = useTranslation();
  const { confirmPassword, confirmWithGoogle } = useAuth();
  const needsPassword = useNeedsPassword();
  const [asking, setAsking] = useState<Asking | null>(null);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Shown | "passwordRequired" | null>(null);
  const field = useRef<HTMLDivElement>(null);

  function ask(options: ConfirmOptions, action: () => Promise<void>) {
    setPassword("");
    setError(null);
    setAsking({ options, action });
  }

  async function go() {
    if (!asking) return;
    if (needsPassword && !password) {
      setError("passwordRequired");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (needsPassword) await confirmPassword(password);
      else if (!(await confirmWithGoogle())) return; // Google window closed: nothing is done, the popup stays
      await asking.action();
      setAsking(null);
    } catch (err) {
      setError(confirmFailure(err) ?? describeError(err));
    } finally {
      setBusy(false);
    }
  }

  const fieldError =
    error === "passwordRequired"
      ? t("auth.errors.passwordRequired")
      : error === "wrongPassword"
        ? t("account.wrongPassword")
        : null;

  // A password to type again: back to the field, so the next try is one keystroke away.
  useEffect(() => {
    if (fieldError) field.current?.querySelector("input")?.focus();
  }, [fieldError]);

  const dialog = asking && (
    <ConfirmDialog
      {...asking.options}
      busy={busy}
      onCancel={() => {
        setAsking(null);
      }}
      onConfirm={() => void go()}
    >
      {needsPassword ? (
        <div ref={field}>
          <TextField
            data-autofocus
            label={t("account.password")}
            hint={t("account.passwordHint")}
            type="password"
            autoComplete="current-password"
            required
            readOnly={busy}
            error={fieldError}
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              setError(null);
            }}
          />
        </div>
      ) : (
        <p className="text-sm text-ink-500">{t("account.googleConfirm")}</p>
      )}
      {error && error !== "passwordRequired" && error !== "wrongPassword" && <ErrorAlert error={error} />}
    </ConfirmDialog>
  );

  return { ask, dialog, busy };
}

export function ErrorAlert({ error }: { error: Shown | null }) {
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
