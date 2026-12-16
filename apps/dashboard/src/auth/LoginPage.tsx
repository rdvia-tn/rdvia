import { useRef, useState, type SyntheticEvent } from "react";
import { useTranslation } from "react-i18next";
import { LanguageSwitcher } from "../components/LanguageSwitcher";
import { Alert, Button, Card, TextField } from "../components/ui";
import { useAuth } from "./AuthProvider";
import { GoogleButton } from "./GoogleButton";

export const MIN_PASSWORD_LENGTH = 8;

type Mode = "signIn" | "signUp";
type Field = "email" | "password";

const errorCode = (err: unknown): string =>
  typeof err === "object" && err !== null && "code" in err ? String(err.code) : "";

/** i18n key for a Firebase Auth error code (auth/...) from the email and password form. */
export function authErrorKey(err: unknown) {
  switch (errorCode(err)) {
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
      // Also what an account created with Google gets here: it has no password.
      return "auth.errors.invalidCredentialsOrGoogle";
    case "auth/email-already-in-use":
      return "auth.errors.emailInUse";
    case "auth/weak-password":
      return "auth.errors.weakPassword";
    case "auth/invalid-email":
      return "auth.errors.invalidEmail";
    case "auth/too-many-requests":
      return "auth.errors.tooManyRequests";
    case "auth/user-disabled":
      return "auth.errors.accountDisabled";
    case "auth/network-request-failed":
      return "errors.network";
    default:
      return "errors.generic";
  }
}

/**
 * i18n key for a failed Google sign-in. Anything unexpected (Google not enabled in the project, domain not
 * authorized, Google's script blocked) reads as "not available": the email form still works.
 */
export function googleErrorKey(err: unknown) {
  switch (errorCode(err)) {
    case "auth/popup-blocked":
      return "auth.errors.popupBlocked";
    case "auth/account-exists-with-different-credential":
      return "auth.errors.emailInUse";
    case "auth/user-disabled":
      return "auth.errors.accountDisabled";
    case "auth/too-many-requests":
      return "auth.errors.tooManyRequests";
    case "auth/network-request-failed":
      return "errors.network";
    default:
      return "auth.errors.googleUnavailable";
  }
}

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface FieldErrors {
  email?: "auth.errors.emailRequired" | "auth.errors.invalidEmail";
  password?: "auth.errors.passwordRequired" | "auth.errors.weakPassword";
}

/** What is wrong with the form before it is sent, per field. Empty when it can go. */
export function validateLogin(mode: Mode, email: string, password: string): FieldErrors {
  const errors: FieldErrors = {};
  const address = email.trim();
  if (!address) errors.email = "auth.errors.emailRequired";
  else if (!EMAIL_SHAPE.test(address)) errors.email = "auth.errors.invalidEmail";
  if (!password) errors.password = "auth.errors.passwordRequired";
  else if (mode === "signUp" && password.length < MIN_PASSWORD_LENGTH) errors.password = "auth.errors.weakPassword";
  return errors;
}

/**
 * Sign-in and sign-up, with email and password or with Google (ADR-0017). Shown on whatever URL was opened, so
 * the user lands on that page once signed in (an invitation link keeps its token).
 */
export function LoginPage() {
  const { t } = useTranslation();
  const { signIn, signUp, signInWithGoogle } = useAuth();
  const [mode, setMode] = useState<Mode>("signIn");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<ReturnType<typeof authErrorKey> | null>(null);
  const [googleError, setGoogleError] = useState<{ key: ReturnType<typeof googleErrorKey>; code: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [googleWaiting, setGoogleWaiting] = useState(false);
  // Clicking the Google button again replaces a window lost behind the browser; only the last click counts.
  const googleAttempt = useRef(0);

  function clearErrors() {
    setFieldErrors({});
    setFormError(null);
    setGoogleError(null);
  }

  async function submit(e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const showOnField = (field: Field, errors: FieldErrors) => {
      setFieldErrors(errors);
      const input = form.elements.namedItem(field);
      if (input instanceof HTMLInputElement) input.focus();
    };
    clearErrors();
    const invalid = validateLogin(mode, email, password);
    if (invalid.email || invalid.password) {
      showOnField(invalid.email ? "email" : "password", invalid);
      return;
    }
    setBusy(true);
    try {
      await (mode === "signIn" ? signIn(email.trim(), password) : signUp(email.trim(), password));
    } catch (err) {
      const key = authErrorKey(err);
      if (key === "auth.errors.invalidEmail") showOnField("email", { email: key });
      else if (key === "auth.errors.weakPassword") showOnField("password", { password: key });
      else setFormError(key);
      setBusy(false);
    }
  }

  async function continueWithGoogle() {
    const attempt = ++googleAttempt.current;
    clearErrors();
    setGoogleWaiting(true);
    try {
      await signInWithGoogle(); // false when the user closed the Google window: back to the form, no message
    } catch (err) {
      if (attempt === googleAttempt.current) setGoogleError({ key: googleErrorKey(err), code: errorCode(err) });
    } finally {
      if (attempt === googleAttempt.current) setGoogleWaiting(false);
    }
  }

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-6 px-4 py-10">
      <div className="flex w-full max-w-sm items-center justify-between">
        {/* Back to the landing page, which shares this site (ADR-0018). */}
        <a href="/" className="text-xl font-bold text-brand">
          {t("app.name")}
        </a>
        <LanguageSwitcher />
      </div>
      <Card className="w-full max-w-sm">
        <h1 className="mb-4 text-lg font-semibold">{t(mode === "signIn" ? "auth.signInTitle" : "auth.signUpTitle")}</h1>
        <div className="flex flex-col gap-3">
          <GoogleButton disabled={busy} onClick={() => void continueWithGoogle()}>
            {t("auth.google")}
          </GoogleButton>
          <p role="status" className={googleWaiting ? "text-center text-sm text-slate-600" : "sr-only"}>
            {googleWaiting ? t("auth.googleWaiting") : ""}
          </p>
          {googleError && (
            <Alert reference={googleError.key === "auth.errors.googleUnavailable" ? googleError.code : null}>
              {t(googleError.key)}
            </Alert>
          )}
        </div>
        <div className="my-4 flex items-center gap-3 text-xs text-slate-500">
          <span className="h-px flex-1 bg-slate-200" aria-hidden="true" />
          {t("auth.or")}
          <span className="h-px flex-1 bg-slate-200" aria-hidden="true" />
        </div>
        <form className="flex flex-col gap-4" onSubmit={(e) => void submit(e)} noValidate>
          <TextField
            label={t("auth.email")}
            name="email"
            type="email"
            autoComplete="email"
            dir="ltr"
            required
            error={fieldErrors.email && t(fieldErrors.email)}
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              setFieldErrors(({ password: kept }) => (kept ? { password: kept } : {}));
            }}
          />
          <TextField
            label={t("auth.password")}
            name="password"
            type="password"
            autoComplete={mode === "signIn" ? "current-password" : "new-password"}
            hint={mode === "signUp" ? t("auth.passwordHint") : undefined}
            dir="ltr"
            required
            minLength={mode === "signUp" ? MIN_PASSWORD_LENGTH : undefined}
            error={fieldErrors.password && t(fieldErrors.password)}
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              setFieldErrors(({ email: kept }) => (kept ? { email: kept } : {}));
            }}
          />
          {formError && <Alert>{t(formError)}</Alert>}
          <Button type="submit" variant="primary" disabled={busy}>
            {busy
              ? t(mode === "signIn" ? "auth.signingIn" : "auth.creatingAccount")
              : t(mode === "signIn" ? "auth.signIn" : "auth.signUp")}
          </Button>
        </form>
        <Button
          variant="ghost"
          className="mt-3 w-full"
          onClick={() => {
            setMode(mode === "signIn" ? "signUp" : "signIn");
            clearErrors();
          }}
        >
          {t(mode === "signIn" ? "auth.toSignUp" : "auth.toSignIn")}
        </Button>
      </Card>
    </div>
  );
}
