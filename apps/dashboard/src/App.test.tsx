import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";

// Where a user lands after signing in. The pages are stand-ins: only the routing around the login page is real.
const { auth, page } = vi.hoisted(() => {
  const auth: { state: unknown } = { state: { status: "signedOut" } };
  return { auth, page: (name: string) => () => <h1>{name}</h1> };
});

vi.mock("./lib/firebase", () => ({ firebase: {} }));
vi.mock("./auth/AuthProvider", () => ({
  AuthProvider: ({ children }: { children: ReactNode }) => children,
  useAuth: () => ({ state: auth.state, signIn: vi.fn(), signUp: vi.fn(), signInWithGoogle: vi.fn(), signOut: vi.fn() }),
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
vi.mock("./inbox/InboxPage", () => ({ InboxPage: page("inbox page") }));
vi.mock("./account/AccountPage", () => ({ AccountPage: page("account page") }));
vi.mock("./onboarding/OnboardingPage", () => ({ OnboardingPage: page("onboarding page") }));
vi.mock("./team/JoinPage", () => ({ JoinPage: page("join page") }));
vi.mock("./team/TeamPage", () => ({ TeamPage: page("team page") }));
vi.mock("./settings/pages", () => ({
  BusinessPage: page("business page"),
  ServicesPage: page("services page"),
  StaffPage: page("staff page"),
  HoursPage: page("hours page"),
  RemindersPage: page("reminders page"),
  CallsPage: page("calls page"),
}));

const owner = { status: "signedIn", user: { email: "amina@example.tn" }, roles: { b1: "owner" } };

/** Open the app signed out at `url`, then sign in. */
function signInAt(url: string) {
  window.history.pushState({}, "", url);
  auth.state = { status: "signedOut" };
  const view = render(<App />);
  expect(screen.getByRole("heading", { name: "Sign in to Rdvia" })).toBeInTheDocument();
  expect(window.location.pathname + window.location.hash).toBe(url); // the login page does not move the user
  auth.state = owner;
  view.rerender(<App />);
}

describe("after signing in", () => {
  beforeEach(() => {
    window.history.pushState({}, "", "/");
  });

  it("opens the home page when no page was asked for", () => {
    signInAt("/");
    expect(screen.getByRole("heading", { name: "home page" })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/home");
  });

  it("opens the page the user asked for", () => {
    signInAt("/services");
    expect(screen.getByRole("heading", { name: "services page" })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/services");
  });

  it("opens the business details page for the owner", () => {
    signInAt("/business");
    expect(screen.getByRole("heading", { name: "business page" })).toBeInTheDocument();
  });

  it("keeps the secret of an invitation link", () => {
    signInAt("/join#b=b2&i=inv1&t=secret");
    expect(screen.getByRole("heading", { name: "join page" })).toBeInTheDocument();
    expect(window.location.hash).toBe("#b=b2&i=inv1&t=secret");
  });
});
