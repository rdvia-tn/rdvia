import { useState, type SyntheticEvent } from "react";
import { useTranslation } from "react-i18next";
import { LanguageSwitcher } from "../components/LanguageSwitcher";
import { Alert, Button, Card, TextField } from "../components/ui";
import { useAuth } from "./AuthProvider";

export const MIN_PASSWORD_LENGTH = 8;

/** i18n key for a Firebase Auth error code (auth/...). */
export function authErrorKey(err: unknown) {
  const code = typeof err === "object" && err !== null && "code" in err ? String(err.code) : "";
  switch (code) {
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
      return "auth.errors.invalidCredentials";
    case "auth/email-already-in-use":
      return "auth.errors.emailInUse";
    case "auth/weak-password":
      return "auth.errors.weakPassword";
    case "auth/invalid-email":
      return "auth.errors.invalidEmail";
    case "auth/too-many-requests":
      return "auth.errors.tooManyRequests";
    case "auth/network-request-failed":
      return "errors.network";
    default:
      return "errors.generic";
  }
}

export function LoginPage() {
  const { t } = useTranslation();
  const { signIn, signUp } = useAuth();
  const [mode, setMode] = useState<"signIn" | "signUp">("signIn");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<ReturnType<typeof authErrorKey> | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    if (mode === "signUp" && password.length < MIN_PASSWORD_LENGTH) {
      setError("auth.errors.weakPassword");
      return;
    }
    setBusy(true);
    try {
      await (mode === "signIn" ? signIn(email.trim(), password) : signUp(email.trim(), password));
    } catch (err) {
      setError(authErrorKey(err));
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-6 px-4 py-10">
      <div className="flex w-full max-w-sm items-center justify-between">
        <span className="text-xl font-bold text-brand">{t("app.name")}</span>
        <LanguageSwitcher />
      </div>
      <Card className="w-full max-w-sm">
        <h1 className="mb-4 text-lg font-semibold">{t(mode === "signIn" ? "auth.signInTitle" : "auth.signUpTitle")}</h1>
        <form className="flex flex-col gap-4" onSubmit={(e) => void submit(e)} noValidate>
          <TextField
            label={t("auth.email")}
            type="email"
            autoComplete="email"
            dir="ltr"
            required
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
            }}
          />
          <TextField
            label={t("auth.password")}
            type="password"
            autoComplete={mode === "signIn" ? "current-password" : "new-password"}
            hint={mode === "signUp" ? t("auth.passwordHint") : undefined}
            dir="ltr"
            required
            minLength={mode === "signUp" ? MIN_PASSWORD_LENGTH : undefined}
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
            }}
          />
          {error && <Alert>{t(error)}</Alert>}
          <Button type="submit" variant="primary" disabled={busy || !email || !password}>
            {t(mode === "signIn" ? "auth.signIn" : "auth.signUp")}
          </Button>
        </form>
        <Button
          variant="ghost"
          className="mt-3 w-full"
          onClick={() => {
            setMode(mode === "signIn" ? "signUp" : "signIn");
            setError(null);
          }}
        >
          {t(mode === "signIn" ? "auth.toSignUp" : "auth.toSignIn")}
        </Button>
      </Card>
    </div>
  );
}
