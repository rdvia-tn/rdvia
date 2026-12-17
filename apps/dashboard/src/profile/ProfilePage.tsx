import { isLanguage } from "@rdvia/i18n";
import { LANGUAGES } from "@rdvia/shared";
import { useState, type CSSProperties, type ReactNode, type SyntheticEvent } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { isWrongPassword } from "../account/logic";
import { useAuth } from "../auth/AuthProvider";
import { MIN_PASSWORD_LENGTH } from "../auth/LoginPage";
import { useBusiness } from "../business/BusinessProvider";
import {
  ArrowRightIcon,
  CalendarIcon,
  CheckIcon,
  ClockIcon,
  GlobeIcon,
  KeyIcon,
  LockIcon,
  MailIcon,
  PencilIcon,
  ShieldIcon,
  SignOutIcon,
  UserIcon,
} from "../components/icons";
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  CardHeader,
  PageHeader,
  SavedNote,
  TextField,
  buttonClass,
  cx,
} from "../components/ui";
import { setLanguage } from "../i18n";
import {
  MAX_NAME_LENGTH,
  authErrorKey,
  cleanName,
  formatAccountDate,
  isWeakPassword,
  passwordProblem,
  shownName,
  signInMethods,
  type ProfileUser,
} from "./logic";

/**
 * Profile page (every member, and accounts that have no business yet): who is signed in, their name, how they sign
 * in, their password and the language of the app. The name and the password live in Firebase Auth and are changed
 * from the browser; nothing here writes to Firestore.
 */
export function ProfilePage() {
  const { t } = useTranslation();
  const { state } = useAuth();
  if (state.status !== "signedIn") return null;
  const { user } = state;
  const methods = signInMethods(user);

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5">
      <PageHeader icon={<UserIcon className="size-5" />} title={t("profile.title")} description={t("profile.intro")} />
      {[
        <IdentityCard key="identity" user={user} operator={state.platformAdmin} />,
        <NameCard key="name" current={cleanName(user.displayName ?? "")} />,
        <SignInCard key="signIn" email={user.email ?? ""} methods={methods} />,
        methods.includes("password") && <PasswordCard key="password" email={user.email ?? ""} />,
        <LanguageCard key="language" />,
        <AccountCard key="account" />,
      ]
        .filter(Boolean)
        .map((card, i) => (
          // The cards come in one after the other.
          <div key={i} className="stagger motion-safe:animate-fade-up" style={{ "--stagger": i } as CSSProperties}>
            {card}
          </div>
        ))}
    </div>
  );
}

/** Who is signed in: avatar, name, email, role, and when the account was created and last used. */
function IdentityCard({ user, operator }: { user: ProfileUser; operator: boolean }) {
  const { t, i18n } = useTranslation();
  const { business, role } = useBusiness();
  const name = shownName(user);
  const hasName = name !== (user.email ?? "");
  const since = formatAccountDate(user.metadata.creationTime, i18n.language);
  const lastSignIn = formatAccountDate(user.metadata.lastSignInTime, i18n.language);

  return (
    <section
      aria-label={t("profile.identity")}
      className="overflow-hidden rounded-2xl border border-ink-100 bg-white shadow-card"
    >
      <div aria-hidden className="surface-ink h-24 sm:h-28">
        <div className="texture-dots h-full" />
      </div>
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3 px-5 pb-5 sm:px-6">
        <Avatar name={name || "?"} size="xl" className="-mt-10 ring-4 motion-safe:animate-pop" />
        <div className="min-w-0 flex-1 basis-48">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <p className="truncate font-display text-xl font-semibold text-ink-900">{name}</p>
            {business && role && (
              <Badge tone={role === "owner" ? "brand" : "neutral"}>
                {t(role === "owner" ? "team.owner" : "team.staffRole")}
              </Badge>
            )}
            {operator && <Badge tone="info">{t("shell.rdvia")}</Badge>}
          </div>
          {hasName && (
            <p className="truncate text-sm text-ink-500">
              <bdi dir="ltr">{user.email}</bdi>
            </p>
          )}
        </div>
      </div>
      <dl className="grid gap-px border-t border-ink-100 bg-ink-100 sm:grid-cols-3">
        {business && role && (
          <Fact icon={<ShieldIcon className="size-4" />} label={t("profile.role")}>
            {t(role === "owner" ? "profile.roleOwner" : "profile.roleStaff", { business: business.name })}
          </Fact>
        )}
        {since && (
          <Fact icon={<CalendarIcon className="size-4" />} label={t("profile.memberSince")}>
            {since}
          </Fact>
        )}
        {lastSignIn && (
          <Fact icon={<ClockIcon className="size-4" />} label={t("profile.lastSignIn")}>
            {lastSignIn}
          </Fact>
        )}
      </dl>
    </section>
  );
}

function Fact({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-3 bg-white px-5 py-4 sm:px-6">
      <span aria-hidden className="mt-0.5 text-ink-400">
        {icon}
      </span>
      <div className="min-w-0">
        <dt className="text-xs font-medium text-ink-500">{label}</dt>
        <dd className="mt-0.5 text-sm font-medium text-ink-900">{children}</dd>
      </div>
    </div>
  );
}

/** The name shown in the menu and on this page. */
function NameCard({ current }: { current: string }) {
  const { t } = useTranslation();
  const { updateName } = useAuth();
  const [name, setName] = useState(current);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<ReturnType<typeof authErrorKey> | null>(null);
  const changed = cleanName(name) !== current;

  async function submit(e: SyntheticEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await updateName(cleanName(name));
      setSaved(true);
    } catch (err) {
      setError(authErrorKey(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader
        icon={<PencilIcon className="size-4.5" />}
        title={t("profile.nameTitle")}
        hint={t("profile.nameHint")}
      />
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
        <TextField
          label={t("profile.name")}
          hint={t("profile.nameFieldHint")}
          autoComplete="name"
          maxLength={MAX_NAME_LENGTH}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setSaved(false);
          }}
        />
        {error && <Alert>{t(error)}</Alert>}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="primary" disabled={busy || !changed}>
            {t("profile.saveName")}
          </Button>
          {saved && !changed && <SavedNote>{t("profile.nameSaved")}</SavedNote>}
        </div>
      </form>
    </Card>
  );
}

/** The email and the sign-in methods of the account. Read-only: the email is the account. */
function SignInCard({ email, methods }: { email: string; methods: readonly ("password" | "google")[] }) {
  const { t } = useTranslation();
  return (
    <Card>
      <CardHeader
        icon={<KeyIcon className="size-4.5" />}
        title={t("profile.signInTitle")}
        hint={t("profile.signInHint")}
      />
      <dl className="grid gap-3 sm:grid-cols-2">
        <Row icon={<MailIcon className="size-4.5" />} label={t("profile.email")}>
          <bdi dir="ltr" className="break-all">
            {email}
          </bdi>
        </Row>
        <Row icon={<LockIcon className="size-4.5" />} label={t("profile.method")}>
          <span className="flex flex-wrap gap-2">
            {methods.map((method) => (
              <Badge key={method} tone={method === "google" ? "info" : "neutral"}>
                {t(`accountRequests.providers.${method}`)}
              </Badge>
            ))}
          </span>
        </Row>
      </dl>
      {!methods.includes("password") && (
        <div className="mt-4">
          <Alert tone="info">{t("profile.googleOnly")}</Alert>
        </div>
      )}
    </Card>
  );
}

function Row({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-ink-100 px-3.5 py-3">
      <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-lg bg-ink-50 text-ink-500">
        {icon}
      </span>
      <div className="min-w-0">
        <dt className="text-xs font-medium text-ink-500">{label}</dt>
        <dd className="mt-0.5 text-sm font-medium text-ink-900">{children}</dd>
      </div>
    </div>
  );
}

type FieldProblem = "wrongPassword" | "weak" | "mismatch" | "same";
type PasswordError = FieldProblem | ReturnType<typeof authErrorKey>;
const isFieldProblem = (error: PasswordError | null): error is FieldProblem =>
  error === "wrongPassword" || error === "weak" || error === "mismatch" || error === "same";

/** Change the password: the current one, then the new one twice. Only for accounts that have a password. */
function PasswordCard({ email }: { email: string }) {
  const { t } = useTranslation();
  const { changePassword } = useAuth();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeated, setRepeated] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<PasswordError | null>(null);

  async function submit(e: SyntheticEvent) {
    e.preventDefault();
    setDone(false);
    const problem = passwordProblem(current, next, repeated, MIN_PASSWORD_LENGTH);
    setError(problem);
    if (problem) return;
    setBusy(true);
    try {
      await changePassword(current, next);
      setCurrent("");
      setNext("");
      setRepeated("");
      setDone(true);
    } catch (err) {
      if (isWrongPassword(err)) setError("wrongPassword");
      else if (isWeakPassword(err)) setError("weak");
      else setError(authErrorKey(err));
    } finally {
      setBusy(false);
    }
  }

  const fieldError = (field: FieldProblem) =>
    error !== field ? undefined : field === "weak" ? t("auth.errors.weakPassword") : t(`profile.errors.${field}`);
  const typing = (set: (value: string) => void) => (e: { target: { value: string } }) => {
    set(e.target.value);
    setDone(false);
  };

  return (
    <Card>
      <CardHeader
        icon={<LockIcon className="size-4.5" />}
        title={t("profile.passwordTitle")}
        hint={t("profile.passwordHint")}
      />
      <form onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-4">
        {/* Lets password managers attach the new password to the right account. */}
        <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
        <TextField
          label={t("profile.currentPassword")}
          type="password"
          autoComplete="current-password"
          required
          value={current}
          error={fieldError("wrongPassword")}
          onChange={typing(setCurrent)}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label={t("profile.newPassword")}
            hint={t("auth.passwordHint")}
            type="password"
            autoComplete="new-password"
            required
            value={next}
            error={fieldError("weak") ?? fieldError("same")}
            onChange={typing(setNext)}
          />
          <TextField
            label={t("profile.repeatPassword")}
            type="password"
            autoComplete="new-password"
            required
            value={repeated}
            error={fieldError("mismatch")}
            onChange={typing(setRepeated)}
          />
        </div>
        {error && !isFieldProblem(error) && <Alert>{t(error)}</Alert>}
        {done && <Alert tone="success">{t("profile.passwordChanged")}</Alert>}
        <div>
          <Button type="submit" variant="primary" disabled={busy || !current || !next || !repeated}>
            {t("profile.changePassword")}
          </Button>
        </div>
      </form>
    </Card>
  );
}

/** Language of the app: one tile per language, each written in its own language. */
function LanguageCard() {
  const { t, i18n } = useTranslation();
  return (
    <Card>
      <CardHeader
        icon={<GlobeIcon className="size-4.5" />}
        title={t("profile.languageTitle")}
        hint={t("profile.languageHint")}
      />
      <fieldset>
        <legend className="sr-only">{t("profile.languageTitle")}</legend>
        <div className="grid gap-3 sm:grid-cols-3">
          {LANGUAGES.map((lang) => {
            const selected = i18n.language === lang;
            return (
              <label
                key={lang}
                className={cx(
                  "flex cursor-pointer items-center justify-between gap-3 rounded-xl border px-4 py-3 transition duration-200",
                  "has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand",
                  selected
                    ? "border-brand bg-brand-50 text-brand-800 shadow-xs"
                    : "border-ink-200 bg-white text-ink-700 hover:border-ink-300 hover:bg-ink-50",
                )}
              >
                <input
                  type="radio"
                  name="language"
                  value={lang}
                  checked={selected}
                  className="sr-only"
                  onChange={(e) => {
                    if (isLanguage(e.target.value)) void setLanguage(e.target.value);
                  }}
                />
                <span lang={lang} className="text-sm font-semibold">
                  {t(`languages.${lang}`)}
                </span>
                <span
                  aria-hidden
                  className={cx(
                    "grid size-5 place-items-center rounded-full transition",
                    selected ? "bg-brand text-white motion-safe:animate-pop" : "border border-ink-300",
                  )}
                >
                  {selected && <CheckIcon className="size-3.5" />}
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>
    </Card>
  );
}

/** The way to the account page (transfer, delete) and the way out. */
function AccountCard() {
  const { t } = useTranslation();
  const { signOut } = useAuth();
  const { business, role } = useBusiness();
  const owner = Boolean(business && role === "owner");
  return (
    <Card>
      <CardHeader
        icon={<ShieldIcon className="size-4.5" />}
        title={t("profile.accountTitle")}
        hint={owner && business ? t("profile.accountHintOwner", { business: business.name }) : t("profile.accountHint")}
      />
      <div className="flex flex-wrap gap-3">
        <Link to="/account" className={buttonClass("secondary")}>
          {t("profile.manageAccount")}
          <ArrowRightIcon className="size-4 rtl:-scale-x-100" />
        </Link>
        <Button
          variant="ghost"
          icon={<SignOutIcon className="size-4 rtl:-scale-x-100" />}
          onClick={() => void signOut()}
        >
          {t("nav.signOut")}
        </Button>
      </div>
    </Card>
  );
}
