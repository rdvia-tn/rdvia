import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NotificationsProvider, useNotifications } from "./notifications";

const ts = (ms: number) => ({ toMillis: () => ms });
const NOW = Date.now();

const mocks = vi.hoisted(() => ({
  businessId: "b1",
  role: "owner",
  attention: { data: [] as unknown[] | undefined, error: null as Error | null },
  bookings: { data: [] as unknown[] | undefined, error: null as Error | null },
}));

// Queries are tagged with their collection, so the live-query stand-in knows which list to give.
vi.mock("firebase/firestore", () => ({
  collection: (_db: unknown, ...path: string[]) => ({ path: path.join("/") }),
  query: (c: { path: string }) => ({ path: c.path }),
  where: () => ({}),
  orderBy: () => ({}),
  limit: () => ({}),
  Timestamp: { fromMillis: (ms: number) => ({ ms }) },
}));
vi.mock("../lib/live", () => ({
  useLiveQuery: (q: { path: string }) => (q.path.endsWith("conversations") ? mocks.attention : mocks.bookings),
}));
vi.mock("../lib/firebase", () => ({ services: () => ({ db: {} }) }));
vi.mock("../business/BusinessProvider", () => ({
  useLoadedBusiness: () => ({ businessId: mocks.businessId, business: { subscription: {} }, role: mocks.role }),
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
      <button type="button" onClick={n.markRead}>
        read
      </button>
    </>
  );
}
const show = () =>
  render(
    <NotificationsProvider>
      <Probe />
    </NotificationsProvider>,
  );
const text = (id: string) => screen.getByTestId(id).textContent;

beforeEach(() => {
  localStorage.clear();
  mocks.businessId = "b1";
  mocks.role = "owner";
  mocks.attention = { data: [{ id: "c1", lastMessageAt: ts(NOW - 60_000), profileName: "Lina" }], error: null };
  mocks.bookings = { data: [], error: null };
});

describe("NotificationsProvider", () => {
  it("gives owners the billing reminder first", () => {
    show();
    expect(text("items")).toBe("billing,attention");
    expect(text("unread")).toBe("2");
  });

  it("gives staff no billing reminder", () => {
    mocks.role = "staff";
    show();
    expect(text("items")).toBe("attention");
  });

  it("keeps what was seen per business", () => {
    const view = show();
    act(() => {
      screen.getByRole("button", { name: "read" }).click();
    });
    expect(text("unread")).toBe("0");
    expect(JSON.parse(localStorage.getItem("rdvia.notifications.b1") ?? "{}")).toHaveProperty("at");

    mocks.businessId = "b2";
    view.rerender(
      <NotificationsProvider>
        <Probe />
      </NotificationsProvider>,
    );
    expect(text("unread")).toBe("2");
  });

  it("says when a source cannot be read", () => {
    mocks.bookings = { data: [], error: new Error("permission-denied") };
    show();
    expect(text("failed")).toBe("true");
  });

  it("announces what arrives while the page is open, not what was there", () => {
    const view = show();
    expect(screen.getByRole("status")).toHaveTextContent("");
    mocks.attention = {
      data: [
        { id: "c2", lastMessageAt: ts(NOW), profileName: "Sami" },
        { id: "c1", lastMessageAt: ts(NOW - 60_000), profileName: "Lina" },
      ],
      error: null,
    };
    view.rerender(
      <NotificationsProvider>
        <Probe />
      </NotificationsProvider>,
    );
    expect(screen.getByRole("status")).toHaveTextContent("New notification. Unread: 3");
  });
});
