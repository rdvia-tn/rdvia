import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../auth/AuthProvider";
import { Alert, TextField } from "../components/ui";
import { describeError, type ShownError } from "../lib/api";
import { confirmFailure, hasPassword } from "./logic";

// Confirming a destructive action (ADR-0014): the server only accepts a sign-in from the last few minutes, so the
// password is asked again, or for an account created with Google, a Google sign-in (ADR-0017). Used by the Account
// page and by the super admins' users list (ADR-0023).

export type Shown = ShownError | NonNullable<ReturnType<typeof confirmFailure>>;

/** True when the signed-in account has a password to ask for; otherwise the confirmation goes through Google. */
export function useNeedsPassword(): boolean {
  const { state } = useAuth();
  return state.status === "signedIn" && hasPassword(state.user);
}

/** Confirm the password (or with Google), run the action, and turn failures into a message. */
export function useConfirmedAction() {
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

export function PasswordField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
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
