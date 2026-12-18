import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Layout } from "./Layout";

const mocks = vi.hoisted(() => ({
  auth: { platformAdmin: false, displayName: null as string | null, signOut: vi.fn(() => Promise.resolve()) },
  role: "owner",
  statsAvailable: true,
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
vi.mock("./business/BusinessProvider", () => ({
  useLoadedBusiness: () => ({ business: { name: "Salon Yasmine", type: "salon" }, role: mocks.role }),
}));
// Statistics are offered only where sample data is acceptable (a dev build): a real owner never sees made-up figures.
vi.mock("./stats/available", () => ({
  get STATS_AVAILABLE() {
    return mocks.statsAvailable;
  },
}));
vi.mock("./billing/BillingBanner", () => ({ BillingBanner: () => null }));

function open(path = "/agenda") {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/agenda" element={<h1>agenda page</h1>} />
          <Route path="/inbox" element={<h1>inbox page</h1>} />
          <Route path="/profile" element={<h1>profile page</h1>} />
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

describe("Layout", () => {
  beforeEach(() => {
    mocks.role = "owner";
    mocks.statsAvailable = true;
    mocks.auth.platformAdmin = false;
    mocks.auth.displayName = null;
    mocks.auth.signOut.mockClear();
  });

  it("gives the owner every page, grouped by what it is for", () => {
    open();
    expect(linkNames()).toEqual([
      "Agenda",
      "Inbox",
      "Services",
      "Staff",
      "Opening hours",
      "Reminders & deposits",
      "Calls",
      "Users",
      "Statistics",
      "Plan & billing",
      "Profile",
      "Account",
    ]);
    for (const group of ["Every day", "Settings", "Management"]) {
      expect(within(menu()).getByText(group)).toBeInTheDocument();
    }
    expect(within(menu()).getByRole("link", { name: "Agenda" })).toHaveAttribute("aria-current", "page");
  });

  it("leaves Statistics out of the menu where sample figures are not allowed (a production build)", () => {
    mocks.statsAvailable = false;
    open();
    expect(linkNames()).not.toContain("Statistics");
    expect(linkNames()).toContain("Users");
  });

  it("gives a staff member the daily pages, the profile and the account only", () => {
    mocks.role = "staff";
    open();
    expect(linkNames()).toEqual(["Agenda", "Inbox", "Profile", "Account"]);
    expect(linkNames()).not.toContain("Statistics"); // even where the page exists, it is the owner's
    expect(within(menu()).queryByText("Settings")).not.toBeInTheDocument();
  });

  it("adds the operator page for a Rdvia operator, whatever the role", () => {
    mocks.role = "staff";
    mocks.auth.platformAdmin = true;
    open();
    expect(linkNames()).toEqual(["Agenda", "Inbox", "Profile", "Account", "Operator"]);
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
