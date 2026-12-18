import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApprovalGate } from "./ApprovalGate";

// A new account waits for a Rdvia operator's approval before setting up a business (ADR-0019).
interface LiveDoc {
  data: unknown;
  error: Error | null;
}
const { live, run } = vi.hoisted(() => {
  const value: LiveDoc = { data: undefined, error: null };
  return { live: { value }, run: vi.fn() };
});

vi.mock("../lib/firebase", () => ({ services: () => ({ db: {} }) }));
vi.mock("firebase/firestore", () => ({ doc: (_db: unknown, ...path: string[]) => ({ path: path.join("/") }) }));
vi.mock("../lib/live", () => ({ useLiveDoc: () => live.value }));
vi.mock("../lib/api", async (importOriginal) => ({ ...(await importOriginal<object>()), run }));
vi.mock("../auth/AuthProvider", () => ({
  useAuth: () => ({
    state: { status: "signedIn", user: { uid: "u1" }, roles: {}, platformAdmin: false },
    signOut: vi.fn(),
  }),
}));

function show(data: unknown, error: Error | null = null) {
  live.value = { data, error };
  return render(
    <MemoryRouter>
      <ApprovalGate>
        <h1>set-up</h1>
      </ApprovalGate>
    </MemoryRouter>,
  );
}

const request = (status: string) => ({ id: "u1", status, requestedAt: {}, decidedAt: null, decidedBy: null });

describe("ApprovalGate", () => {
  beforeEach(() => {
    run.mockReset();
    run.mockResolvedValue({ status: "pending" });
  });

  it("waits while the request loads", () => {
    show(undefined);
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(run).not.toHaveBeenCalled();
  });

  it("asks for approval once when the account has no request, and says it is waiting", () => {
    const view = show(null);
    expect(run).toHaveBeenCalledExactlyOnceWith({ type: "account.requestAccess" });
    expect(screen.getByRole("heading", { name: "Your account is waiting for approval" })).toBeInTheDocument();
    view.rerender(
      <MemoryRouter>
        <ApprovalGate>
          <h1>set-up</h1>
        </ApprovalGate>
      </MemoryRouter>,
    );
    expect(run).toHaveBeenCalledOnce();
  });

  it("keeps a pending account out of the set-up, with its account page and sign-out at hand", () => {
    show(request("pending"));
    expect(screen.getByRole("heading", { name: "Your account is waiting for approval" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "set-up" })).toBeNull();
    expect(screen.getByRole("link", { name: "Account" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
    expect(run).not.toHaveBeenCalled();
  });

  it("tells a rejected account", () => {
    show(request("rejected"));
    expect(screen.getByRole("heading", { name: "Your account was not approved" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "set-up" })).toBeNull();
  });

  it("opens the set-up once approved", () => {
    show(request("approved"));
    expect(screen.getByRole("heading", { name: "set-up" })).toBeInTheDocument();
  });

  it("shows an error when the request cannot be sent", async () => {
    run.mockRejectedValue(new Error("offline"));
    show(null);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });
});
