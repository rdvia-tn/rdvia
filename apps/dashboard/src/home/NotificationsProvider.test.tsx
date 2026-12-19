import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NotificationsProvider, useNotifications } from "./notifications";

const ts = (ms: number) => ({ toMillis: () => ms });
const NOW = Date.now();

interface Live {
  data: unknown[] | undefined;
  error: Error | null;
}
interface Mocks {
  businessId: string | null;
  role: string | null;
  operator: boolean;
  attention: Live;
  bookings: Live;
  events: Live;
  platform: Live;
  filters: Map<string, unknown[][]>;
}
const mocks = vi.hoisted((): Mocks => {
  const live = (): Live => ({ data: [], error: null });
  return {
    businessId: "b1",
    role: "owner",
    operator: false,
    attention: live(),
    bookings: live(),
    events: live(),
    platform: live(),
    /** The filters each query was built with, by collection. */
    filters: new Map<string, unknown[][]>(),
  };
});

// Queries are tagged with their collection and filters, so the live-query stand-in knows which list to give.
vi.mock("firebase/firestore", () => ({
  collection: (_db: unknown, ...path: string[]) => ({ path: path.join("/") }),
  query: (c: { path: string }, ...constraints: { where?: unknown[] }[]) => {
    mocks.filters.set(
      c.path,
      constraints.flatMap((x) => (x.where ? [x.where] : [])),
    );
    return { path: c.path };
  },
  where: (...args: unknown[]) => ({ where: args }),
  orderBy: () => ({}),
  limit: () => ({}),
  documentId: () => "__name__",
  Timestamp: { fromMillis: (ms: number) => ({ ms }) },
}));
vi.mock("../lib/live", () => ({
  useLiveQuery: (q: { path: string } | null) => {
    if (!q) return { data: [], error: null };
    if (q.path.endsWith("conversations")) return mocks.attention;
    if (q.path.endsWith("appointments")) return mocks.bookings;
    if (q.path === "operatorNotifications") return mocks.platform;
    return mocks.events;
  },
}));
vi.mock("../lib/firebase", () => ({ services: () => ({ db: {} }) }));
vi.mock("../auth/AuthProvider", () => ({
  useAuth: () => ({ state: { status: "signedIn", user: { uid: "me" }, platformAdmin: mocks.operator } }),
}));
vi.mock("../business/BusinessProvider", () => ({
  useBusiness: () => ({
    businessId: mocks.businessId,
    business: mocks.businessId ? { subscription: {} } : null,
    role: mocks.role,
  }),
  localized: () => "",
}));
// A payment is due for every business here; whether it is shown depends on the role.
vi.mock("../billing/logic", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  businessEntitlements: () => ({}),
  bannerFor: () => ({ kind: "suspended" }),
}));

function Probe() {
  const n = useNotifications();
  return (
    <>
      <p data-testid="items">{n.items?.map((i) => i.kind).join(",")}</p>
      <p data-testid="unread">{n.unread}</p>
      <p data-testid="failed">{String(n.failed)}</p>
      <p data-testid="incomplete">{String(n.incomplete)}</p>
      <button type="button" onClick={n.markRead}>
        read
      </button>
    </>
  );
}
// A new element each time: React skips a rerender with the very same one.
const tree = () => (
  <NotificationsProvider>
    <Probe />
  </NotificationsProvider>
);
const show = () => render(tree());
const text = (id: string) => screen.getByTestId(id).textContent;
const event = (id: string, at: number, uid = "u2") => ({
  id,
  at: ts(at),
  action: "appointment.create",
  actor: { type: "member", uid },
  target: { type: "appointment", id: "a1" },
  audience: "team",
  details: {},
});

beforeEach(() => {
  localStorage.clear();
  mocks.businessId = "b1";
  mocks.role = "owner";
  mocks.operator = false;
  mocks.filters.clear();
  mocks.attention = { data: [{ id: "c1", lastMessageAt: ts(NOW - 60_000), profileName: "Lina" }], error: null };
  mocks.bookings = { data: [], error: null };
  mocks.events = { data: [event("n1", NOW - 120_000)], error: null };
  mocks.platform = {
    data: [{ id: "p1", at: ts(NOW - 30_000), action: "account.request", actor: { type: "user", uid: "u9" } }],
    error: null,
  };
});

describe("NotificationsProvider", () => {
  it("gives owners the billing reminder first, then what happened, newest first", () => {
    show();
    expect(text("items")).toBe("billing,attention,event");
    expect(text("unread")).toBe("3");
    // The owner reads every notification of the business.
    expect(mocks.filters.get("businesses/b1/notifications")).toEqual([]);
  });

  it("gives staff no billing reminder, and asks for the team's notifications only", () => {
    mocks.role = "staff";
    show();
    expect(text("items")).toBe("attention,event");
    expect(mocks.filters.get("businesses/b1/notifications")).toEqual([["audience", "==", "team"]]);
  });

  it("adds the platform's news for super admins only", () => {
    mocks.operator = true;
    show();
    expect(text("items")).toBe("billing,platform,attention,event");
    expect(mocks.filters.has("operatorNotifications")).toBe(true);
  });

  it("works for a super admin outside any business", () => {
    mocks.operator = true;
    mocks.businessId = null;
    mocks.role = null;
    show();
    expect(text("items")).toBe("platform");
    act(() => {
      screen.getByRole("button", { name: "read" }).click();
    });
    expect(JSON.parse(localStorage.getItem("rdvia.notifications.platform") ?? "{}")).toHaveProperty("at");
  });

  it("does not count what the person did as new", () => {
    mocks.events = { data: [event("n1", NOW - 120_000, "me")], error: null };
    mocks.attention = { data: [], error: null };
    mocks.role = "staff";
    show();
    expect(text("items")).toBe("event");
    expect(text("unread")).toBe("0");
  });

  it("keeps what was seen per business", () => {
    const view = show();
    act(() => {
      screen.getByRole("button", { name: "read" }).click();
    });
    expect(text("unread")).toBe("0");
    expect(JSON.parse(localStorage.getItem("rdvia.notifications.b1") ?? "{}")).toHaveProperty("at");

    mocks.businessId = "b2";
    view.rerender(tree());
    expect(text("unread")).toBe("3");
  });

  it("tells the home page when its sources fail, and the bell when its own do", () => {
    mocks.bookings = { data: [], error: new Error("permission-denied") };
    const view = show();
    expect(text("failed")).toBe("true");
    expect(text("incomplete")).toBe("false");

    mocks.bookings = { data: [], error: null };
    mocks.events = { data: [], error: new Error("failed-precondition") };
    view.rerender(tree());
    expect(text("failed")).toBe("false");
    expect(text("incomplete")).toBe("true");
  });

  it("announces what arrives while the page is open, not what was there", () => {
    const view = show();
    expect(screen.getByRole("status")).toHaveTextContent("");
    mocks.events = { data: [event("n2", NOW), event("n1", NOW - 120_000)], error: null };
    view.rerender(tree());
    expect(screen.getByRole("status")).toHaveTextContent("New notification. Unread: 4");
  });
});
