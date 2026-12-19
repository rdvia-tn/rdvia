import { MIN_PASSWORD_LENGTH } from "@rdvia/shared";
import { useRef, useState, type CSSProperties, type ReactNode, type SyntheticEvent } from "react";
import { useTranslation } from "react-i18next";
import { CheckIcon } from "../components/icons";
import { LanguageSwitcher } from "../components/LanguageSwitcher";
import { ThemeToggle } from "../components/ThemeToggle";
import { Alert, Button, Logo, TextField, cx } from "../components/ui";
import { useAuth } from "./AuthProvider";
import { GoogleButton } from "./GoogleButton";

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
    <div className="grid min-h-dvh bg-surface lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]">
      <BrandPanel />
      <div className="flex flex-col px-4 py-5 sm:px-8">
        <div className="flex items-center gap-3">
          {/* Back to the landing page, which shares this site (ADR-0018). On wide screens the link is in the panel. */}
          <a href="/" className="rounded-lg lg:hidden">
            <Logo className="text-2xl" />
          </a>
          <span className="ms-auto flex items-center gap-1">
            <LanguageSwitcher />
            <ThemeToggle />
          </span>
        </div>
        <div className="m-auto w-full max-w-sm py-10 motion-safe:animate-fade-up">
          <h1 className="text-[1.75rem] leading-tight text-ink-900">
            {t(mode === "signIn" ? "auth.signInTitle" : "auth.signUpTitle")}
          </h1>
          <p className="mt-2 mb-8 text-sm text-ink-500">
            {t(mode === "signIn" ? "welcome.signInIntro" : "welcome.signUpIntro")}
          </p>
          <div className="flex flex-col gap-3">
            <GoogleButton disabled={busy} onClick={() => void continueWithGoogle()}>
              {t("auth.google")}
            </GoogleButton>
            <p role="status" className={googleWaiting ? "text-center text-sm text-ink-500" : "sr-only"}>
              {googleWaiting ? t("auth.googleWaiting") : ""}
            </p>
            {googleError && (
              <Alert reference={googleError.key === "auth.errors.googleUnavailable" ? googleError.code : null}>
                {t(googleError.key)}
              </Alert>
            )}
          </div>
          <div className="my-6 flex items-center gap-3 text-xs text-ink-400">
            <span className="h-px flex-1 bg-ink-200" aria-hidden="true" />
            {t("auth.or")}
            <span className="h-px flex-1 bg-ink-200" aria-hidden="true" />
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
            <Button type="submit" variant="primary" size="lg" className="mt-1" disabled={busy}>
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
        </div>
      </div>
    </div>
  );
}

/**
 * The product in a few lines, beside the form on wide screens: the promise, three points, and one moment, a Sidi Bou
 * Said window at dusk with the example conversation answered at night in it.
 */
function BrandPanel() {
  const { t } = useTranslation();
  const points = ["agenda", "languages", "reminders"] as const;
  const chat = [
    { from: "client", key: "welcome.chat.client1", time: "23:47" },
    { from: "assistant", key: "welcome.chat.assistant1", time: "23:47" },
    { from: "client", key: "welcome.chat.client2", time: "23:48" },
    { from: "assistant", key: "welcome.chat.assistant2", time: "23:48" },
  ] as const;
  return (
    <aside className="hidden border-e border-ink-200/70 bg-paper lg:flex lg:flex-col lg:gap-10 lg:p-10 xl:p-14">
      <a
        href="/"
        className="self-start rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand"
      >
        <Logo />
      </a>
      <div className="my-auto grid items-center gap-10 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] xl:gap-12">
        <div className="max-w-md motion-safe:animate-fade-up">
          <p className="text-sm font-medium text-brand-700">{t("welcome.eyebrow")}</p>
          <p className="mt-3 text-4xl leading-[1.1] font-medium tracking-tight text-ink-900 rtl:leading-snug rtl:tracking-normal">
            {t("welcome.title")}
          </p>
          <p className="mt-4 text-base text-ink-500">{t("welcome.text")}</p>
          <ul className="mt-6 flex flex-col gap-3">
            {points.map((point, i) => (
              <li
                key={point}
                style={{ "--stagger": i + 2 } as CSSProperties}
                className="stagger flex items-center gap-3 text-sm text-ink-600 motion-safe:animate-fade-up"
              >
                <span
                  aria-hidden
                  className="grid size-6 shrink-0 place-items-center rounded-full bg-brand-50 text-brand"
                >
                  <CheckIcon className="size-3.5" />
                </span>
                {t(`welcome.points.${point}`)}
              </li>
            ))}
          </ul>
        </div>
        <Window>
          <figure
            aria-label={t("welcome.chatLabel")}
            className="overflow-hidden rounded-2xl bg-night text-white shadow-pop ring-1 ring-white/10"
          >
            <div className="flex items-center gap-3 border-b border-white/8 bg-night-2 px-4 py-3">
              <span
                aria-hidden
                className="grid size-8 place-items-center rounded-full bg-brand text-sm font-semibold text-on-brand [unicode-bidi:isolate]"
              >
                R
              </span>
              <span className="text-sm leading-tight font-medium" dir="ltr">
                Rdvia
                <span className="block text-xs font-normal text-white/60">WhatsApp</span>
              </span>
            </div>
            <ul className="flex flex-col gap-2 p-4">
              {chat.map((line, i) => (
                <li
                  key={line.key}
                  style={{ "--stagger": i * 3 + 5 } as CSSProperties}
                  className={cx(
                    "stagger flex max-w-[85%] flex-wrap items-end gap-x-3 gap-y-1 rounded-xl px-3 py-2 text-sm",
                    "motion-safe:animate-pop",
                    line.from === "client"
                      ? "self-start rounded-ss-sm bg-night-3"
                      : "self-end rounded-se-sm bg-brand text-on-brand",
                  )}
                >
                  <span>{t(line.key)}</span>
                  <time
                    dir="ltr"
                    className={cx(
                      "ms-auto font-mono text-[11px] tabular-nums",
                      line.from === "client" ? "text-white/65" : "text-on-brand",
                    )}
                  >
                    {line.time}
                  </time>
                </li>
              ))}
            </ul>
          </figure>
        </Window>
      </div>
    </aside>
  );
}

/**
 * An arched window in a whitewashed wall, the Sidi Bou Said blue sea at dusk behind it and a branch of bougainvillea
 * over its corner. Drawn in CSS and SVG, decorative: the conversation inside carries the meaning.
 */
function Window({ children }: { children: ReactNode }) {
  return (
    <div className="relative w-full max-w-md justify-self-center motion-safe:animate-rise">
      <div className="relative overflow-hidden rounded-t-[12rem] rounded-b-3xl bg-linear-to-b from-dusk-100 via-dusk-200 to-sea-200 shadow-lift ring-[10px] ring-surface">
        <span
          aria-hidden
          className="absolute inset-x-0 top-14 mx-auto size-20 rounded-full bg-linear-to-b from-dusk-50 to-dusk-300"
        />
        <span aria-hidden className="absolute inset-x-0 bottom-0 h-[58%] bg-linear-to-b from-sea-500 to-sea-900" />
        <span aria-hidden className="absolute inset-x-0 bottom-[58%] h-px bg-white/50" />
        <div className="relative z-10 px-4 pt-36 pb-4">{children}</div>
      </div>
      <Bougainvillea className="pointer-events-none absolute -top-6 -start-8 z-20 w-40 rtl:-scale-x-100" />
    </div>
  );
}

/** A branch of bougainvillea: leaves and magenta bracts. */
function Bougainvillea({ className }: { className?: string }) {
  const flowers = [
    [30, 34, 11, "fill-bloom-500"],
    [50, 22, 9, "fill-bloom-400"],
    [18, 54, 8, "fill-bloom-400"],
    [66, 36, 10, "fill-bloom-500"],
    [44, 48, 8, "fill-bloom-300"],
    [84, 22, 7, "fill-bloom-400"],
    [98, 40, 6, "fill-bloom-300"],
  ] as const;
  return (
    <svg viewBox="0 0 120 80" aria-hidden focusable="false" className={className}>
      <path
        d="M4 70C30 56 58 30 116 18"
        className="fill-none stroke-leaf-700"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <path d="M58 30c6-10 18-12 22-10-4 8-14 12-22 10Z" className="fill-leaf-500" />
      <path d="M26 52c-2-10 6-18 12-18 0 8-6 16-12 18Z" className="fill-leaf-600" />
      <path d="M96 22c4-8 14-8 18-6-4 6-12 8-18 6Z" className="fill-leaf-500" />
      {flowers.map(([cx, cy, r, tone]) => (
        <g key={`${String(cx)}-${String(cy)}`} className={tone}>
          <circle cx={cx - r * 0.45} cy={cy - r * 0.2} r={r * 0.62} />
          <circle cx={cx + r * 0.45} cy={cy - r * 0.2} r={r * 0.62} />
          <circle cx={cx} cy={cy + r * 0.42} r={r * 0.62} />
          <circle cx={cx} cy={cy} r={r * 0.16} className="fill-petal" />
        </g>
      ))}
    </svg>
  );
}
