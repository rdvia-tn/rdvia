import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, expect, it, vi } from "vitest";
import type { ActivityItem, Seen } from "./activity";
import { NotificationBell, NotificationsContext, type Notifications } from "./notifications";

vi.mock("../business/BusinessProvider", () => ({
  useLoadedBusiness: () => ({ business: { timezone: "Africa/Tunis" }, services: [] }),
  localized: (name: Record<string, string>) => name.en ?? "",
}));
vi.mock("../lib/firebase", () => ({ services: () => ({}) }));

const NOW = Date.now();
const ITEMS: ActivityItem[] = [
  { kind: "attention", id: "attention:c1", at: NOW - 60_000, href: "/inbox/c1", name: "Lina" },
  { kind: "attention", id: "attention:c2", at: NOW - 3_600_000 * 5, href: "/inbox/c2", name: null },
];

function show(value: Partial<Notifications> = {}) {
  const markRead = vi.fn();
  const context: Notifications = {
    items: ITEMS,
    attention: [],
    bookings: [],
    failed: false,
    seen: { at: NOW - 3_600_000, billing: null } satisfies Seen,
    unread: 1,
    markRead,
    ...value,
  };
  render(
    <MemoryRouter initialEntries={["/home"]}>
      <NotificationsContext.Provider value={context}>
        <button type="button">elsewhere</button>
        <NotificationBell variant="icon" />
        <Routes>
          <Route path="/home" element={<h1>home page</h1>} />
          <Route path="/inbox/:id" element={<h1>inbox page</h1>} />
        </Routes>
      </NotificationsContext.Provider>
    </MemoryRouter>,
  );
  return { markRead };
}

const bell = () => screen.getByRole("button", { name: /^Notifications/ });

describe("NotificationBell", () => {
  it("says how many are new in its name", () => {
    show();
    expect(bell()).toHaveAccessibleName("Notifications, new: 1");
    expect(bell()).toHaveAttribute("aria-expanded", "false");
  });

  it("has a plain name when nothing is new", () => {
    show({ unread: 0 });
    expect(bell()).toHaveAccessibleName("Notifications");
  });

  it("opens the list, marks it read and shows what was new", async () => {
    const { markRead } = show();
    await userEvent.click(bell());

    const panel = screen.getByRole("dialog", { name: "Notifications" });
    expect(bell()).toHaveAttribute("aria-expanded", "true");
    expect(markRead).toHaveBeenCalledOnce();
    expect(within(panel).getByRole("heading", { name: "Notifications" })).toHaveFocus();

    const links = within(panel).getAllByRole("link");
    expect(links[0]).toHaveTextContent("\u2068Lina\u2069 is waiting for a reply");
    expect(links[0]).toHaveTextContent("New");
    expect(links[1]).toHaveTextContent("\u2068Client\u2069 is waiting for a reply");
    expect(links[1]).not.toHaveTextContent("New");
  });

  it("closes with Escape and gives focus back to the bell", async () => {
    show();
    await userEvent.click(bell());
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(bell()).toHaveFocus();
  });

  it("closes on a click elsewhere", async () => {
    show();
    await userEvent.click(bell());
    await userEvent.click(screen.getByRole("button", { name: "elsewhere" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens the conversation and closes", async () => {
    show();
    await userEvent.click(bell());
    await userEvent.click(screen.getByRole("link", { name: /Lina\u2069 is waiting/ }));
    expect(screen.getByRole("heading", { name: "inbox page" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says when there is nothing", async () => {
    show({ items: [], unread: 0 });
    await userEvent.click(bell());
    expect(screen.getByText("Nothing new")).toBeInTheDocument();
  });
});
