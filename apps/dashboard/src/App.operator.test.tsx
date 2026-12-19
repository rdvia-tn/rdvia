import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";

// Where a Rdvia operator (ADR-0015) lands and how they reach the operator page. The routing, the layout's menu and
// the header outside the layout are real; the pages are stand-ins.
const { auth, biz, page } = vi.hoisted(() => {
  const state: unknown = { status: "signedOut" };
  const context: unknown = {};
  return {
    auth: { state, signOut: vi.fn(() => Promise.resolve()) },
    biz: { value: context },
    page: (name: string) => () => <h1>{name}</h1>,
  };
});

vi.mock("./lib/firebase", () => ({ firebase: {} }));
vi.mock("./auth/AuthProvider", () => ({
  AuthProvider: ({ children }: { children: ReactNode }) => children,
  useAuth: () => ({ state: auth.state, signOut: auth.signOut }),
}));
vi.mock("./business/BusinessProvider", () => ({
  BusinessProvider: ({ children }: { children: ReactNode }) => children,
  useBusiness: () => biz.value,
  useLoadedBusiness: () => biz.value,
}));
vi.mock("./billing/BillingBanner", () => ({ BillingBanner: () => null }));
vi.mock("./billing/BillingPage", () => ({ BillingPage: page("billing page") }));
vi.mock("./billing/OperatorPage", () => ({ OperatorPage: page("operator page") }));
vi.mock("./agenda/AgendaPage", () => ({ AgendaPage: page("agenda page") }));
vi.mock("./home/HomePage", () => ({ HomePage: page("home page") }));
vi.mock("./home/notifications", () => ({
  NotificationsProvider: ({ children }: { children: ReactNode }) => children,
  NotificationBell: ({ anchor }: { anchor?: string }) => <span data-testid="bell" data-anchor={anchor} />,
}));
vi.mock("./inbox/InboxPage", () => ({ InboxPage: page("inbox page") }));
vi.mock("./account/AccountPage", () => ({ AccountPage: page("account page") }));
// The approval of new accounts (ADR-0019) has its own test: here it only marks where it applies.
vi.mock("./account/ApprovalGate", () => ({
  ApprovalGate: ({ children }: { children: ReactNode }) => <div data-testid="approval-gate">{children}</div>,
}));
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
// The onboarding page is real (its header matters here); its forms are not.
vi.mock("./onboarding/ProfileForm", () => ({ ProfileForm: () => null }));
vi.mock("./settings/ServicesEditor", () => ({ ServicesEditor: () => null }));
vi.mock("./settings/StaffEditor", () => ({ StaffEditor: () => null }));
vi.mock("./settings/HoursForm", () => ({ HoursForm: () => null }));

const account = (platformAdmin: boolean) => ({
  status: "signedIn",
  user: { email: "ops@example.tn" },
  roles: {},
  platformAdmin,
});
const OPERATOR = account(true);
const NOT_OPERATOR = account(false);

const NO_BUSINESS = { businessId: null, role: null, business: undefined, services: undefined, staff: undefined };
const business = (onboarded: boolean, role = "owner") => ({
  businessId: "b1",
  role,
  business: { name: "Salon", onboarded },
  services: [],
  staff: [],
});
const CANNOT_LOAD = { ...business(true), business: undefined, error: new Error("permission-denied") };

function open(url: string, state: unknown, context: object) {
  window.history.pushState({}, "", url);
  auth.state = state;
  biz.value = { error: null, ...context };
  render(<App />);
}

const heading = (name: string) => screen.getByRole("heading", { level: 1, name });
const link = (name: string) => screen.queryByRole("link", { name });

describe("a Rdvia operator", () => {
  beforeEach(() => {
    auth.signOut.mockClear();
  });

  describe("with no business", () => {
    it("lands on the operator page, with the notifications bell", () => {
      open("/", OPERATOR, NO_BUSINESS);
      expect(heading("operator page")).toBeInTheDocument();
      expect(window.location.pathname).toBe("/operator");
      // Its list opens against the whole header: the bell is not at the screen's edge there (WCAG 1.4.10).
      const bell = screen.getByTestId("bell");
      expect(bell).toHaveAttribute("data-anchor", "parent");
      expect(bell.closest("header")).toHaveClass("relative");
    });

    it("can sign out, change language and open their account from there", async () => {
      open("/operator", OPERATOR, NO_BUSINESS);
      expect(screen.getByRole("combobox", { name: "Language" })).toBeInTheDocument();
      expect(link("Account")).toHaveAttribute("href", "/account");
      expect(link("Set up your business")).toBeNull(); // operators usually have none

      await userEvent.click(screen.getByRole("button", { name: "Sign out" }));
      expect(auth.signOut).toHaveBeenCalledOnce();
    });

    it("still reaches onboarding by its address, with a link back", async () => {
      open("/onboarding", OPERATOR, NO_BUSINESS);
      expect(heading("Set up your business")).toBeInTheDocument();
      expect(screen.queryByTestId("approval-gate")).toBeNull(); // operators need no approval

      await userEvent.click(screen.getByRole("link", { name: "Super admin" }));
      expect(heading("operator page")).toBeInTheDocument();
    });
  });

  describe("with a business still being set up", () => {
    it("starts with the set-up, as every owner does", () => {
      open("/", OPERATOR, business(false));
      expect(heading("Set up your business")).toBeInTheDocument();
      expect(window.location.pathname).toBe("/onboarding");
    });

    it("goes to the operator page and back", async () => {
      open("/onboarding", OPERATOR, business(false));
      await userEvent.click(screen.getByRole("link", { name: "Super admin" }));
      expect(heading("operator page")).toBeInTheDocument();

      await userEvent.click(screen.getByRole("link", { name: "Set up your business" }));
      expect(heading("Set up your business")).toBeInTheDocument();
    });
  });

  describe("with a business", () => {
    it("lands on the home page and finds the operator page in the menu", async () => {
      open("/", OPERATOR, business(true));
      expect(heading("home page")).toBeInTheDocument();

      const menu = screen.getByRole("navigation", { name: "Main navigation" });
      await userEvent.click(within(menu).getByRole("link", { name: "Super admin" }));

      expect(heading("operator page")).toBeInTheDocument();
      expect(window.location.pathname).toBe("/operator");
      expect(within(menu).getByRole("link", { name: "Super admin" })).toHaveAttribute("aria-current", "page");
      expect(within(menu).getByRole("link", { name: "Agenda" })).toBeInTheDocument(); // still inside the dashboard
    });

    it("has the menu entry as a staff member too", () => {
      open("/agenda", OPERATOR, business(true, "staff"));
      const menu = screen.getByRole("navigation", { name: "Main navigation" });
      expect(within(menu).getByRole("link", { name: "Super admin" })).toBeInTheDocument();
      expect(within(menu).queryByRole("link", { name: "Plan & billing" })).toBeNull();
    });

    it("keeps the operator page when their own business cannot load", () => {
      open("/operator", OPERATOR, CANNOT_LOAD);
      expect(heading("operator page")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
    });
  });
});

describe("someone who is not an operator", () => {
  it("starts with the set-up when they have no business, and can sign out there", async () => {
    open("/", NOT_OPERATOR, NO_BUSINESS);
    expect(heading("Set up your business")).toBeInTheDocument();
    expect(window.location.pathname).toBe("/onboarding");
    expect(link("Super admin")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(auth.signOut).toHaveBeenCalled();
  });

  it("waits for approval before setting up a first business, not once one exists", () => {
    open("/onboarding", NOT_OPERATOR, NO_BUSINESS);
    expect(screen.getByTestId("approval-gate")).toBeInTheDocument();
    cleanup();
    open("/onboarding", NOT_OPERATOR, business(false));
    expect(heading("Set up your business")).toBeInTheDocument();
    expect(screen.queryByTestId("approval-gate")).toBeNull();
  });

  it("is sent away from the operator page", () => {
    open("/operator", NOT_OPERATOR, NO_BUSINESS);
    expect(window.location.pathname).toBe("/onboarding");
  });

  it("has no operator entry in the menu, and no operator page", () => {
    open("/operator", NOT_OPERATOR, business(true));
    expect(heading("home page")).toBeInTheDocument();
    expect(window.location.pathname).toBe("/home");
    expect(link("Super admin")).toBeNull();
  });

  it("sees the usual error when their business cannot load", () => {
    open("/operator", NOT_OPERATOR, CANNOT_LOAD);
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "operator page" })).toBeNull();
  });
});
