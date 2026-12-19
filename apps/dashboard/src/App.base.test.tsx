import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";

// The app as deployed: under /app/ of the landing page's address (ADR-0018). Pages are stand-ins.
const { auth, page } = vi.hoisted(() => {
  const auth: { state: unknown } = { state: { status: "signedOut" } };
  return { auth, page: (name: string) => () => <h1>{name}</h1> };
});

vi.mock("./lib/base", () => ({ basePath: "/app", appUrl: (origin: string) => `${origin}/app/` }));
vi.mock("./lib/firebase", () => ({ firebase: {} }));
vi.mock("./auth/AuthProvider", () => ({
  AuthProvider: ({ children }: { children: ReactNode }) => children,
  useAuth: () => ({ state: auth.state, signOut: vi.fn() }),
}));
vi.mock("./business/BusinessProvider", () => ({
  BusinessProvider: ({ children }: { children: ReactNode }) => children,
  useBusiness: () => ({
    businessId: "b1",
    business: { name: "Salon", onboarded: true },
    services: [],
    staff: [],
    role: "owner",
    error: null,
  }),
}));
vi.mock("./Layout", async () => ({ Layout: (await import("react-router")).Outlet }));
vi.mock("./agenda/AgendaPage", () => ({ AgendaPage: page("agenda page") }));
vi.mock("./home/HomePage", () => ({ HomePage: page("home page") }));
vi.mock("./home/notifications", () => ({
  NotificationsProvider: ({ children }: { children: ReactNode }) => children,
  NotificationBell: () => null,
}));
vi.mock("./billing/BillingPage", () => ({ BillingPage: page("billing page") }));
vi.mock("./billing/OperatorPage", () => ({ OperatorPage: page("operator page") }));
vi.mock("./settings/pages", () => ({
  BusinessPage: page("business page"),
  ServicesPage: page("services page"),
  StaffPage: page("staff page"),
  HoursPage: page("hours page"),
  RemindersPage: page("reminders page"),
  CallsPage: page("calls page"),
}));

const user = { email: "amina@example.tn" };

function openAt(url: string, state: unknown) {
  window.history.pushState({}, "", url);
  auth.state = state;
  render(<App />);
}

describe("under /app/", () => {
  beforeEach(() => {
    window.history.pushState({}, "", "/app/");
  });

  it("opens the page asked for", () => {
    openAt("/app/billing", { status: "signedIn", user, roles: { b1: "owner" }, platformAdmin: false });
    expect(screen.getByRole("heading", { name: "billing page" })).toBeInTheDocument();
  });

  it("opens the operator page for an operator", () => {
    openAt("/app/operator", { status: "signedIn", user, roles: {}, platformAdmin: true });
    expect(screen.getByRole("heading", { name: "operator page" })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/app/operator");
  });
});
