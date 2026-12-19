import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, expect, it, vi } from "vitest";
import type { ActivityItem, Seen } from "./activity";
import { NotificationBell, NotificationsContext, type Notifications } from "./notifications";

vi.mock("../business/BusinessProvider", () => ({
  useBusiness: () => ({
    businessId: "b1",
    business: { timezone: "Africa/Tunis" },
    services: [{ id: "s1", name: { en: "Haircut" } }],
    staff: [{ id: "st1", name: "Amel" }],
  }),
  localized: (name: Record<string, string>) => name.en ?? "",
}));
vi.mock("../lib/firebase", () => ({ services: () => ({ db: {} }) }));
// Names come from the records: the clients and members the list asks for.
vi.mock("firebase/firestore", () => ({
  collection: (_db: unknown, ...path: string[]) => ({ path: path.join("/") }),
  query: (c: { path: string }) => ({ path: c.path }),
  where: () => ({}),
  documentId: () => "__name__",
}));
vi.mock("../lib/live", () => ({
  useLiveQuery: (q: { path: string } | null) => {
    if (q?.path.endsWith("clients")) return { data: [{ id: "cl1", name: "Sami" }], error: null };
    if (q?.path.endsWith("members")) return { data: [{ id: "u2", email: "amel@example.test" }], error: null };
    return { data: [], error: null };
  },
}));

const NOW = Date.now();
const ITEMS: ActivityItem[] = [
  { kind: "attention", id: "attention:c1", at: NOW - 60_000, href: "/inbox/c1", name: "Lina", mine: false },
  { kind: "attention", id: "attention:c2", at: NOW - 3_600_000 * 5, href: "/inbox/c2", name: null, mine: false },
];
const START = Date.UTC(2026, 11, 21, 9, 0); // Monday 21 Dec 2026, 10:00 in Tunis
const event = (over: Partial<Extract<ActivityItem, { kind: "event" }>>): ActivityItem => ({
  kind: "event",
  id: "event:n1",
  at: NOW - 120_000,
  href: "/agenda",
  mine: false,
  action: "appointment.create",
  actor: { type: "member", uid: "u2" },
  target: { type: "appointment", id: "a1" },
  details: { serviceId: "s1", staffId: "st1", startAt: START, clientId: "cl1" },
  ...over,
});
const platform = (over: Partial<Extract<ActivityItem, { kind: "platform" }>>): ActivityItem => ({
  kind: "platform",
  id: "platform:p1",
  at: NOW - 60_000,
  href: "/operator",
  mine: false,
  action: "account.request",
  actor: { type: "user", uid: "u9" },
  business: null,
  businessType: null,
  ...over,
});

function show(value: Partial<Notifications> = {}, anchor: "button" | "parent" = "button") {
  const markRead = vi.fn();
  const context: Notifications = {
    items: ITEMS,
    attention: [],
    bookings: [],
    failed: false,
    incomplete: false,
    seen: { at: NOW - 3_600_000, billing: null } satisfies Seen,
    unread: 1,
    markRead,
    ...value,
  };
  render(
    <MemoryRouter initialEntries={["/home"]}>
      <NotificationsContext.Provider value={context}>
        <button type="button">elsewhere</button>
        <NotificationBell variant="icon" anchor={anchor} />
        <Routes>
          <Route path="/home" element={<h1>home page</h1>} />
          <Route path="/inbox/:id" element={<h1>inbox page</h1>} />
          <Route path="/agenda" element={<h1>agenda page</h1>} />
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

  it("opens its list under the bell, or against the header where the bell is not at the screen's edge", async () => {
    show();
    await userEvent.click(bell());
    const pinned = screen.getByRole("dialog");
    expect(pinned.parentElement).toHaveClass("relative");
    expect(pinned).toHaveClass("end-0", "top-full", "w-[min(23rem,calc(100vw-1.5rem))]");
    cleanup();

    show({}, "parent");
    await userEvent.click(bell());
    const header = screen.getByRole("dialog");
    // No positioned wrapper: the list takes the header's end edge and at most its width (WCAG 1.4.10).
    expect(header.parentElement).not.toHaveClass("relative");
    expect(header).toHaveClass("end-0", "top-full", "w-[min(23rem,100%)]");
  });

  it("says when there is nothing", async () => {
    show({ items: [], unread: 0 });
    await userEvent.click(bell());
    expect(screen.getByText("Nothing new")).toBeInTheDocument();
  });

  it("names the client, the booking and who made it, from the records", async () => {
    show({ items: [event({})] });
    await userEvent.click(bell());
    const link = screen.getByRole("link", { name: /New booking/ });
    expect(link).toHaveTextContent("New booking: \u2068Sami\u2069");
    expect(link).toHaveTextContent("Haircut, ");
    expect(link).toHaveTextContent("by \u2068amel@example.test\u2069");
    await userEvent.click(link);
    expect(screen.getByRole("heading", { name: "agenda page" })).toBeInTheDocument();
  });

  it("says what the person did themselves, the assistant and Rdvia support", async () => {
    show({
      items: [
        event({ id: "event:n1", mine: true, actor: { type: "member", uid: "me" } }),
        event({ id: "event:n2", actor: { type: "ai" }, action: "appointment.cancelled" }),
        event({
          id: "event:n3",
          actor: { type: "operator", uid: "op" },
          action: "service.update",
          href: "/services",
          target: { type: "service", id: "s1" },
          details: {},
        }),
      ],
    });
    await userEvent.click(bell());
    const links = screen.getAllByRole("link");
    expect(links[0]).toHaveTextContent("by you");
    expect(links[1]).toHaveTextContent("Booking cancelled: \u2068Sami\u2069");
    expect(links[1]).toHaveTextContent("by the assistant");
    expect(links[2]).toHaveTextContent("Service changed: \u2068Haircut\u2069");
    expect(links[2]).toHaveTextContent("by Rdvia support");
  });

  it("names team members, and someone who is no longer on the team", async () => {
    show({
      items: [
        event({
          id: "event:n1",
          action: "member.add",
          target: { type: "member", id: "u2" },
          details: {},
          href: "/team",
        }),
        event({
          id: "event:n2",
          action: "member.leave",
          target: { type: "member", id: "gone" },
          details: {},
          href: "/team",
        }),
      ],
    });
    await userEvent.click(bell());
    const links = screen.getAllByRole("link");
    expect(links[0]).toHaveTextContent("\u2068amel@example.test\u2069 joined the team");
    expect(links[1]).toHaveTextContent("\u2068A team member\u2069 left the team");
  });

  it("shows the platform's news to super admins, a waitlist sign-up without a link", async () => {
    show({
      items: [
        platform({ id: "platform:p1" }),
        platform({ id: "platform:p2", action: "business.create", business: { id: "b9", name: "Salon Yasmine" } }),
        platform({
          id: "platform:p3",
          action: "waitlist.signup",
          href: null,
          actor: { type: "visitor" },
          businessType: "salon",
        }),
      ],
    });
    await userEvent.click(bell());
    const panel = screen.getByRole("dialog", { name: "Notifications" });
    const links = within(panel).getAllByRole("link");
    expect(links).toHaveLength(2);
    expect(links[0]).toHaveTextContent("New account waiting for approval");
    expect(links[0]).toHaveTextContent("Super admin");
    expect(links[0]).toHaveAttribute("href", "/operator");
    expect(links[1]).toHaveTextContent("New business: \u2068Salon Yasmine\u2069");
    expect(within(panel).getByText("New waitlist sign-up: Beauty salon / barber")).toBeInTheDocument();
  });

  it("lists what came and warns when a source could not be read", async () => {
    show({ incomplete: true });
    await userEvent.click(bell());
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.getAllByRole("link")).toHaveLength(2);
  });
});
