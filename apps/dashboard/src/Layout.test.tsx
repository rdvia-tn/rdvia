import { render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Layout } from "./Layout";

const mocks = vi.hoisted(() => ({
  auth: { platformAdmin: false, displayName: null as string | null, signOut: vi.fn(() => Promise.resolve()) },
  role: "owner",
  support: null as { uid: string; businessId: string; name: string; expiresAt: number } | null,
  enterSupport: vi.fn(),
  leaveSupport: vi.fn(),
  run: vi.fn(() => Promise.resolve({ ok: true })),
}));
vi.mock("./auth/AuthProvider", () => ({
  useAuth: () => ({
    state: {
      status: "signedIn",
      user: { email: "amina@example.tn", displayName: mocks.auth.displayName },
      platformAdmin: mocks.auth.platformAdmin,
    },
    signOut: mocks.auth.signOut,
  }),
}));
vi.mock("./business/BusinessProvider", () => {
  const context = () => ({
    business: { name: "Salon Yasmine", type: "salon" },
    role: mocks.role,
    support: mocks.support,
    enterSupport: mocks.enterSupport,
    leaveSupport: mocks.leaveSupport,
  });
  return { useBusiness: context, useLoadedBusiness: context };
});
vi.mock("./lib/firebase", () => ({ services: () => ({}) }));
vi.mock("./lib/api", async (importOriginal) => ({ ...(await importOriginal<object>()), run: mocks.run }));
vi.mock("./billing/BillingBanner", () => ({ BillingBanner: () => null }));
vi.mock("./home/notifications", () => ({
  NotificationsProvider: ({ children }: { children: ReactNode }) => children,
  NotificationBell: () => null,
}));

function open(path = "/agenda") {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/agenda" element={<h1>agenda page</h1>} />
          <Route path="/inbox" element={<h1>inbox page</h1>} />
          <Route path="/profile" element={<h1>profile page</h1>} />
          <Route path="/operator" element={<h1>operator page</h1>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}
const menu = () => screen.getByRole("navigation", { name: "Main navigation" });
const linkNames = () =>
  within(menu())
    .getAllByRole("link")
    .map((a) => a.textContent);

// After leaving, the page changes once the close call settles: on a busy CI runner that takes more than the default
// second, and a text query is much cheaper than a role query over the whole layout.
const operatorPage = () => screen.findByText("operator page", { selector: "h1" }, { timeout: 5000 });

describe("Layout", () => {
  beforeEach(() => {
    mocks.role = "owner";
    mocks.auth.platformAdmin = false;
    mocks.auth.displayName = null;
    mocks.auth.signOut.mockClear();
    mocks.support = null;
    mocks.leaveSupport.mockClear();
    mocks.enterSupport.mockClear();
    mocks.run.mockClear();
  });

  describe("support access (ADR-0022)", () => {
    const SUPPORT = { uid: "op1", businessId: "b1", name: "Salon Yasmine", expiresAt: Date.now() + 3_600_000 };

    it("says nothing in the person's own business", () => {
      open();
      expect(screen.queryByText(/Support access/)).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Leave" })).not.toBeInTheDocument();
    });

    it("says whose business a Rdvia operator is working in, and as what", () => {
      mocks.auth.platformAdmin = true;
      mocks.support = SUPPORT;
      open();
      expect(
        screen.getByText(/^Support access: you are working in Salon Yasmine as Rdvia support, until \d/),
      ).toBeInTheDocument();
      // Under their name: not "Owner", which they are not.
      const profile = screen.getByRole("link", { name: /^Profile: / });
      expect(profile).toHaveTextContent("Rdvia support");
      expect(profile).not.toHaveTextContent("Owner");
      // Plenty of time left: no warning yet.
      expect(screen.queryByRole("button", { name: "Stay one more hour" })).not.toBeInTheDocument();
    });

    it("warns five minutes before the end, and opens the business for one more hour on request", async () => {
      const later = "2026-12-19T18:00:00.000Z";
      mocks.auth.platformAdmin = true;
      mocks.support = { ...SUPPORT, expiresAt: Date.now() + 2 * 60_000 };
      mocks.run.mockResolvedValueOnce({ ok: true, expiresAt: later } as never);
      open();
      expect(await screen.findByText(/^Your support access to Salon Yasmine ends at \d/)).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Stay one more hour" }));
      expect(mocks.run).toHaveBeenCalledWith({ type: "support.open", businessId: "b1" });
      expect(mocks.enterSupport).toHaveBeenCalledWith("b1", "Salon Yasmine", Date.parse(later));
    });

    it("ends the access on the server and goes back to the operator page when they leave", async () => {
      mocks.auth.platformAdmin = true;
      mocks.support = SUPPORT;
      open();
      await userEvent.click(screen.getByRole("button", { name: "Leave" }));
      expect(mocks.run).toHaveBeenCalledWith({ type: "support.close", businessId: "b1" });
      expect(mocks.leaveSupport).toHaveBeenCalledOnce();
      expect(await operatorPage()).toBeInTheDocument();
    });

    it("still leaves the screen when the server cannot be reached", async () => {
      mocks.auth.platformAdmin = true;
      mocks.support = SUPPORT;
      mocks.run.mockRejectedValueOnce(new Error("offline"));
      open();
      await userEvent.click(screen.getByRole("button", { name: "Leave" }));
      expect(mocks.leaveSupport).toHaveBeenCalledOnce();
      expect(await operatorPage()).toBeInTheDocument();
    });
  });

  it("gives the owner every page, grouped by what it is for", () => {
    open();
    expect(linkNames()).toEqual([
      "Home",
      "Agenda",
      "Inbox",
      "Business details",
      "Services",
      "Staff",
      "Opening hours",
      "Reminders & deposits",
      "Calls",
      "Users",
      "Plan & billing",
      "Profile",
      "Account",
    ]);
    for (const group of ["Every day", "Settings", "Management"]) {
      expect(within(menu()).getByText(group)).toBeInTheDocument();
    }
    expect(within(menu()).getByRole("link", { name: "Agenda" })).toHaveAttribute("aria-current", "page");
  });

  it("gives a staff member the daily pages, the profile and the account only", () => {
    mocks.role = "staff";
    open();
    expect(linkNames()).toEqual(["Home", "Agenda", "Inbox", "Profile", "Account"]);
    expect(within(menu()).queryByText("Settings")).not.toBeInTheDocument();
  });

  it("adds the operator page for a Rdvia operator, whatever the role", () => {
    mocks.role = "staff";
    mocks.auth.platformAdmin = true;
    open();
    expect(linkNames()).toEqual(["Home", "Agenda", "Inbox", "Profile", "Account", "Super admin"]);
    // The role in this business, then the platform one (ADR-0023).
    expect(screen.getByText("Staff · Super admin")).toBeInTheDocument();
  });

  it("says which business and which account are open, and signs out", async () => {
    open();
    expect(screen.getByText("Salon Yasmine")).toBeInTheDocument();
    expect(screen.getByText("Beauty salon / barber")).toBeInTheDocument();
    expect(screen.getByText("amina@example.tn")).toBeInTheDocument();
    expect(screen.getByText("Owner")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(mocks.auth.signOut).toHaveBeenCalledOnce();
  });

  it("shows the person's name once they gave one, and opens the profile from it", async () => {
    mocks.auth.displayName = "Amina Trabelsi";
    open();
    expect(screen.queryByText("amina@example.tn")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("link", { name: "Profile: Amina Trabelsi" }));
    expect(screen.getByRole("heading", { name: "profile page" })).toBeInTheDocument();
  });

  it("keeps the language list inside a header, where it is on every screen size", () => {
    open();
    const language = screen.getByRole("combobox", { name: "Language" });
    expect(language.closest("header")).not.toBeNull();
  });

  describe("on a small screen", () => {
    const drawer = () => screen.queryByRole("dialog", { name: "Main navigation" });

    it("opens the menu in a drawer, starting on its close button", async () => {
      open();
      expect(drawer()).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Open menu" }));
      expect(drawer()).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Close menu" })).toHaveFocus();
    });

    it("closes the drawer with its button", async () => {
      open();
      await userEvent.click(screen.getByRole("button", { name: "Open menu" }));
      await userEvent.click(screen.getByRole("button", { name: "Close menu" }));
      expect(drawer()).not.toBeInTheDocument();
    });

    it("closes the drawer when a page is chosen", async () => {
      open();
      await userEvent.click(screen.getByRole("button", { name: "Open menu" }));
      const dialog = screen.getByRole("dialog", { name: "Main navigation" });
      await userEvent.click(within(dialog).getByRole("link", { name: "Inbox" }));
      expect(screen.getByRole("heading", { name: "inbox page" })).toBeInTheDocument();
      expect(drawer()).not.toBeInTheDocument();
    });
  });
});
