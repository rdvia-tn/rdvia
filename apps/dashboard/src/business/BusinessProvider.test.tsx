import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BusinessProvider, useBusiness } from "./BusinessProvider";

// Support access in the dashboard (ADR-0022): which business is shown, for whom, for how long, and what happens at
// the end. Firestore is replaced by a table of documents by path; the server's own checks have their own tests.
const mocks = vi.hoisted(() => {
  const roles: Record<string, string> = { own: "owner" };
  const docs: Record<string, { data: unknown; error: Error | null }> = {};
  return { auth: { uid: "op1", platformAdmin: true, roles }, docs };
});
vi.mock("../auth/AuthProvider", () => ({
  useAuth: () => ({
    state: {
      status: "signedIn",
      user: { uid: mocks.auth.uid },
      roles: mocks.auth.roles,
      platformAdmin: mocks.auth.platformAdmin,
    },
  }),
}));
vi.mock("../lib/firebase", () => ({ services: () => ({ db: {} }) }));
vi.mock("firebase/firestore", () => ({
  doc: (_db: unknown, ...segments: string[]) => ({ path: segments.join("/") }),
  collection: (parent: { path: string }, name: string) => ({ path: `${parent.path}/${name}` }),
}));
vi.mock("../lib/live", () => ({
  useLiveDoc: (ref: { path: string } | null) =>
    ref ? (mocks.docs[ref.path] ?? { data: undefined, error: null }) : { data: null, error: null },
  useLiveQuery: (ref: { path: string } | null) => ({ data: ref ? [] : undefined, error: null }),
}));

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 11, 19, 10, 0);
const SALON = { data: { id: "b9", name: "Salon Yasmine", onboarded: true }, error: null };
const OWN = { data: { id: "own", name: "Cabinet Anas", onboarded: true }, error: null };

/** What the dashboard sees, written out so the test reads it from the page. */
function Probe({ expiresAt }: { expiresAt: number }) {
  const { businessId, role, support, supportEnded, business, error, enterSupport, leaveSupport } = useBusiness();
  const { pathname } = useLocation();
  const shown = business === undefined ? "loading" : (business?.name ?? null);
  return (
    <>
      <output data-testid="state">
        {JSON.stringify({ businessId, role, support, supportEnded, business: shown, error: error?.message ?? null })}
      </output>
      <p data-testid="path">{pathname}</p>
      <button
        type="button"
        onClick={() => {
          enterSupport("b9", "Salon Yasmine", expiresAt);
        }}
      >
        open
      </button>
      <button
        type="button"
        onClick={() => {
          // The delete command returns while the lost access is about to be noticed: both land before the next render.
          leaveSupport({ name: "Salon Yasmine", reason: "deleted", expiresAt: Date.now() });
          vi.advanceTimersByTime(0);
        }}
      >
        deleted
      </button>
    </>
  );
}

function show(expiresAt = NOW + HOUR) {
  render(
    <MemoryRouter initialEntries={["/agenda"]}>
      <BusinessProvider>
        <Probe expiresAt={expiresAt} />
      </BusinessProvider>
    </MemoryRouter>,
  );
}

interface Seen {
  businessId: string | null;
  role: string | null;
  support: { uid: string; businessId: string; name: string; expiresAt: number } | null;
  supportEnded: { name: string; reason: string; expiresAt: number } | null;
  business: string | null;
  error: string | null;
}
const seen = (): Seen => JSON.parse(screen.getByTestId("state").textContent) as Seen;
const path = () => screen.getByTestId("path").textContent;
const openBusiness = () => {
  fireEvent.click(screen.getByRole("button", { name: "open" }));
};

describe("BusinessProvider: support access (ADR-0022)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    vi.setSystemTime(NOW);
    sessionStorage.clear();
    localStorage.clear();
    mocks.auth.uid = "op1";
    mocks.auth.platformAdmin = true;
    mocks.docs = { "businesses/b9": SALON, "businesses/own": OWN };
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows the opened business as its owner sees it, and keeps it for this tab only", () => {
    show();
    expect(seen()).toMatchObject({ businessId: "own", support: null, business: "Cabinet Anas" });

    openBusiness();
    const session = { uid: "op1", businessId: "b9", name: "Salon Yasmine", expiresAt: NOW + HOUR };
    expect(seen()).toMatchObject({ businessId: "b9", role: "owner", support: session, business: "Salon Yasmine" });
    expect(JSON.parse(sessionStorage.getItem("rdvia.support") ?? "null")).toEqual(session);
  });

  it("ignores a session left in the tab by another account, or once the operator role is gone", () => {
    const session = { uid: "op2", businessId: "b9", name: "Salon Yasmine", expiresAt: NOW + HOUR };
    sessionStorage.setItem("rdvia.support", JSON.stringify(session));
    show();
    expect(seen()).toMatchObject({ businessId: "own", support: null });

    mocks.auth.uid = "op2";
    mocks.auth.platformAdmin = false;
    show();
    expect(screen.getAllByTestId("state").map((s) => (JSON.parse(s.textContent) as Seen).support)).toEqual([
      null,
      null,
    ]);
  });

  it("goes back to the Operator page at the end of the hour and says so, until the next opening", () => {
    show();
    openBusiness();
    act(() => {
      vi.advanceTimersByTime(HOUR - 1);
    });
    expect(seen().support).not.toBeNull();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(seen()).toMatchObject({
      businessId: "own",
      support: null,
      supportEnded: { name: "Salon Yasmine", reason: "expired", expiresAt: NOW + HOUR },
    });
    expect(path()).toBe("/operator");
    expect(sessionStorage.getItem("rdvia.support")).toBeNull();

    openBusiness();
    expect(seen()).toMatchObject({ businessId: "b9", supportEnded: null });
  });

  it("leaves at once, without an error screen, when the business can no longer be read", () => {
    mocks.docs["businesses/b9"] = { data: undefined, error: new Error("permission-denied") };
    show();
    openBusiness();
    // While leaving: loading, not the error.
    expect(seen()).toMatchObject({ businessId: "b9", business: "loading", error: null });

    act(() => {
      vi.advanceTimersByTime(0);
    });
    expect(seen()).toMatchObject({ support: null, supportEnded: { reason: "lost" }, business: "Cabinet Anas" });
    expect(path()).toBe("/operator");
  });

  it("counts a read refused in the last minute as the end of the hour", () => {
    mocks.docs["businesses/b9"] = { data: null, error: null };
    show(NOW + 30_000);
    openBusiness();
    act(() => {
      vi.advanceTimersByTime(0);
    });
    expect(seen().supportEnded).toMatchObject({ reason: "expired" });
  });

  it("says the business was deleted, not that the access ended early, when both happen at once", () => {
    mocks.docs["businesses/b9"] = { data: null, error: null };
    show();
    openBusiness();
    fireEvent.click(screen.getByRole("button", { name: "deleted" }));
    expect(seen()).toMatchObject({ support: null, supportEnded: { name: "Salon Yasmine", reason: "deleted" } });
    expect(path()).toBe("/operator");
  });
});
