import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router";
import { useTranslation } from "react-i18next";
import { AccountPage } from "./account/AccountPage";
import { AgendaPage } from "./agenda/AgendaPage";
import { AuthProvider, useAuth } from "./auth/AuthProvider";
import { BillingPage } from "./billing/BillingPage";
import { OperatorPage } from "./billing/OperatorPage";
import { LoginPage } from "./auth/LoginPage";
import { BusinessProvider, useBusiness } from "./business/BusinessProvider";
import { Alert, Button, Spinner } from "./components/ui";
import { Layout } from "./Layout";
import { basePath } from "./lib/base";
import { firebase } from "./lib/firebase";
import { OnboardingPage } from "./onboarding/OnboardingPage";
import { paymentOutcome, PaymentResultPage } from "./payments/PaymentResultPage";
import { CallsPage, HoursPage, RemindersPage, ServicesPage, StaffPage } from "./settings/pages";
import { InboxPage } from "./inbox/InboxPage";
import { JoinPage } from "./team/JoinPage";
import { TeamPage } from "./team/TeamPage";

export function App() {
  const { t } = useTranslation();
  const outcome = paymentOutcome(window.location.pathname, basePath);
  if (outcome) return <PaymentResultPage outcome={outcome} />;
  if (!firebase) {
    return (
      <div className="mx-auto max-w-lg p-8">
        <Alert>{t("app.configMissing")}</Alert>
      </div>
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

function AuthGate() {
  const { state } = useAuth();
  if (state.status === "loading") return <Spinner />;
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
  const operatorRoute = operator && <Route path="/operator" element={<OperatorPage />} />;

  if (operator && pathname === "/operator") {
    return <Routes>{operatorRoute}</Routes>;
  }
  if (error || (businessId && business === null)) {
    return (
      <div className="mx-auto flex max-w-lg flex-col gap-4 p-8">
        <Alert>{t(error ? "errors.permission" : "errors.domain.not_found")}</Alert>
        <Button onClick={() => void signOut()}>{t("nav.signOut")}</Button>
      </div>
    );
  }
  if (businessId && (!business || !services || !staff)) return <Spinner />;

  if (!business?.onboarded) {
    return (
      <Routes>
        <Route path="/onboarding" element={<OnboardingPage />} />
        <Route path="/join" element={<JoinPage />} />
        {operatorRoute}
        <Route
          path="/account"
          element={
            <div className="mx-auto max-w-3xl px-4 py-8">
              <AccountPage />
            </div>
          }
        />
        <Route path="*" element={<Navigate to="/onboarding" replace />} />
      </Routes>
    );
  }
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route path="/agenda" element={<AgendaPage />} />
        <Route path="/inbox" element={<InboxPage />} />
        <Route path="/inbox/:conversationId" element={<InboxPage />} />
        <Route path="/join" element={<JoinPage />} />
        <Route path="/account" element={<AccountPage />} />
        {role === "owner" && (
          <>
            <Route path="/services" element={<ServicesPage />} />
            <Route path="/staff" element={<StaffPage />} />
            <Route path="/hours" element={<HoursPage />} />
            <Route path="/reminders" element={<RemindersPage />} />
            <Route path="/calls" element={<CallsPage />} />
            <Route path="/team" element={<TeamPage />} />
            <Route path="/billing" element={<BillingPage />} />
          </>
        )}
        <Route path="*" element={<Navigate to="/agenda" replace />} />
      </Route>
    </Routes>
  );
}
