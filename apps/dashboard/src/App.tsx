import type { ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router";
import { useTranslation } from "react-i18next";
import { AccountPage } from "./account/AccountPage";
import { ApprovalGate } from "./account/ApprovalGate";
import { AgendaPage } from "./agenda/AgendaPage";
import { HomePage } from "./home/HomePage";
import { NotificationBell, NotificationsProvider } from "./home/notifications";
import { AuthProvider, useAuth } from "./auth/AuthProvider";
import { BillingPage } from "./billing/BillingPage";
import { OperatorPage } from "./billing/OperatorPage";
import { LoginPage } from "./auth/LoginPage";
import { BusinessProvider, useBusiness } from "./business/BusinessProvider";
import { OutsideHeader } from "./components/OutsideHeader";
import { SignOutIcon } from "./components/icons";
import { Alert, Button, Card, Logo, Spinner } from "./components/ui";
import { Layout } from "./Layout";
import { basePath } from "./lib/base";
import { firebase } from "./lib/firebase";
import { OnboardingPage } from "./onboarding/OnboardingPage";
import { SupportBanner } from "./operator/SupportBanner";
import { paymentOutcome, PaymentResultPage } from "./payments/PaymentResultPage";
import { ProfilePage } from "./profile/ProfilePage";
import { BusinessPage, CallsPage, HoursPage, RemindersPage, ServicesPage, StaffPage } from "./settings/pages";
import { InboxPage } from "./inbox/InboxPage";
import { JoinPage } from "./team/JoinPage";
import { TeamPage } from "./team/TeamPage";

export function App() {
  const { t } = useTranslation();
  const outcome = paymentOutcome(window.location.pathname, basePath);
  if (outcome) return <PaymentResultPage outcome={outcome} />;
  if (!firebase) {
    return (
      <Centered>
        <Alert>{t("app.configMissing")}</Alert>
      </Centered>
    );
  }
  return (
    <AuthProvider>
      <BrowserRouter basename={basePath}>
        <AuthGate />
      </BrowserRouter>
    </AuthProvider>
  );
}

/** A small page in the middle of the screen, under the logo: loading and the errors that stop the app. */
function Centered({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto flex min-h-dvh max-w-lg flex-col items-center justify-center gap-6 p-6">
      <Logo className="text-2xl motion-safe:animate-fade-in" />
      <div className="w-full">{children}</div>
    </div>
  );
}

function Loading() {
  return (
    <Centered>
      <Spinner />
    </Centered>
  );
}

function AuthGate() {
  const { state } = useAuth();
  if (state.status === "loading") return <Loading />;
  if (state.status === "signedOut") return <LoginPage />;
  return (
    <BusinessProvider>
      <AppRoutes />
    </BusinessProvider>
  );
}

/** Onboarding until the business is set up, then the dashboard. Settings pages are owner-only. */
function AppRoutes() {
  const { t } = useTranslation();
  const { signOut, state } = useAuth();
  const { businessId, business, services, staff, role, error } = useBusiness();
  const { pathname } = useLocation(); // inside the router: without the /app base (ADR-0018)
  // Rdvia operators (ADR-0015) are usually not members of any business: their page works without one.
  const operator = state.status === "signedIn" && state.platformAdmin;

  if (error || (businessId && business === null)) {
    // The operator page does not need the operator's own business: it stays reachable when that one cannot load.
    if (operator && pathname === "/operator") return <OperatorOutside settingUp={false} />;
    return (
      <Centered>
        <Card className="flex flex-col gap-4">
          <Alert>{t(error ? "errors.permission" : "errors.domain.not_found")}</Alert>
          <div>
            <Button icon={<SignOutIcon className="size-4 rtl:-scale-x-100" />} onClick={() => void signOut()}>
              {t("nav.signOut")}
            </Button>
          </div>
        </Card>
      </Centered>
    );
  }
  if (businessId && (!business || !services || !staff)) return <Loading />;

  if (!business?.onboarded) {
    return (
      <>
        {/* An operator who opened a business still being set up (ADR-0022) keeps the way out. */}
        <SupportBanner />
        <Routes>
          {/* A new account sets up its business once a Rdvia operator approves it (ADR-0019); operators need no approval. */}
          <Route
            path="/onboarding"
            element={
              businessId || operator ? (
                <OnboardingPage />
              ) : (
                <ApprovalGate>
                  <OnboardingPage />
                </ApprovalGate>
              )
            }
          />
          <Route path="/join" element={<JoinPage />} />
          {operator && <Route path="/operator" element={<OperatorOutside settingUp={Boolean(business)} />} />}
          <Route
            path="/profile"
            element={
              <BeforeSetup other={{ to: "/account", label: t("nav.account") }}>
                <ProfilePage />
              </BeforeSetup>
            }
          />
          <Route
            path="/account"
            element={
              <BeforeSetup other={{ to: "/profile", label: t("nav.profile") }}>
                <AccountPage />
              </BeforeSetup>
            }
          />
          {/* An operator with no business comes for the operator page; everyone else starts by setting one up. */}
          <Route path="*" element={<Navigate to={operator && !businessId ? "/operator" : "/onboarding"} replace />} />
        </Routes>
      </>
    );
  }
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route path="/home" element={<HomePage />} />
        <Route path="/agenda" element={<AgendaPage />} />
        <Route path="/inbox" element={<InboxPage />} />
        <Route path="/inbox/:conversationId" element={<InboxPage />} />
        <Route path="/join" element={<JoinPage />} />
        <Route path="/account" element={<AccountPage />} />
        <Route path="/profile" element={<ProfilePage />} />
        {operator && <Route path="/operator" element={<OperatorPage />} />}
        {role === "owner" && (
          <>
            <Route path="/business" element={<BusinessPage />} />
            <Route path="/services" element={<ServicesPage />} />
            <Route path="/staff" element={<StaffPage />} />
            <Route path="/hours" element={<HoursPage />} />
            <Route path="/reminders" element={<RemindersPage />} />
            <Route path="/calls" element={<CallsPage />} />
            <Route path="/team" element={<TeamPage />} />
            <Route path="/billing" element={<BillingPage />} />
          </>
        )}
        <Route path="*" element={<Navigate to="/home" replace />} />
      </Route>
    </Routes>
  );
}

/** Profile or account before the business is set up: the way back to set-up, and the link to the other page. */
function BeforeSetup({ other, children }: { other: { to: string; label: string }; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="mx-auto flex min-h-dvh max-w-3xl flex-col gap-6 px-4 py-8">
      <OutsideHeader links={[{ to: "/onboarding", label: t("onboarding.title") }, other]} />
      <main>{children}</main>
    </div>
  );
}

/**
 * The operator page for an operator whose dashboard is not there (no business, or one still being set up), with the
 * bell: new accounts, businesses and waitlist sign-ups reach super admins here too (ADR-0024).
 */
function OperatorOutside({ settingUp }: { settingUp: boolean }) {
  const { t } = useTranslation();
  return (
    <NotificationsProvider>
      <div className="mx-auto flex min-h-dvh max-w-4xl flex-col gap-6 px-4 py-8">
        <OutsideHeader
          links={[
            ...(settingUp ? [{ to: "/onboarding", label: t("onboarding.title") }] : []),
            { to: "/profile", label: t("nav.profile") },
            { to: "/account", label: t("nav.account") },
          ]}
          extra={<NotificationBell variant="icon" anchor="parent" />}
        />
        <main>
          <OperatorPage />
        </main>
      </div>
    </NotificationsProvider>
  );
}
