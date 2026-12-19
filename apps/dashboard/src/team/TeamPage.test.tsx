import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type * as Firestore from "firebase/firestore";
import type * as Api from "../lib/api";
import { TeamPage } from "./TeamPage";

const mocks = vi.hoisted(() => ({
  members: [] as { id: string; role: string; email: string }[],
  run: vi.fn(),
}));
vi.mock("../auth/AuthProvider", () => ({
  useAuth: () => ({ state: { status: "signedIn", user: { uid: "u-amina" } } }),
}));
vi.mock("../business/BusinessProvider", () => ({ useLoadedBusiness: () => ({ businessId: "b1" }) }));
vi.mock("../lib/api", async (original) => ({ ...(await original<typeof Api>()), run: mocks.run }));
vi.mock("../lib/firebase", () => ({ services: () => ({ db: {} }) }));
// The page reads two live lists: the members, and the pending invitations (none here).
vi.mock("../lib/live", () => ({
  useLiveQuery: (q: { path?: string }) => ({ data: q.path?.endsWith("members") ? mocks.members : [] }),
}));
vi.mock("firebase/firestore", async (original) => ({
  ...(await original<typeof Firestore>()),
  collection: (_db: unknown, ...path: string[]) => ({ path: path.join("/") }),
  query: (base: unknown) => base,
  orderBy: () => ({}),
  where: () => ({}),
}));

const removeButton = () => screen.getByRole("button", { name: "Remove" });
const dialog = () => screen.getByRole("dialog", { name: "Remove from the team" });

beforeAll(() => {
  // jsdom has no modal <dialog>: mark it open, which is what the browser does.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
});

beforeEach(() => {
  mocks.members = [
    { id: "u-amina", role: "owner", email: "amina@example.tn" },
    { id: "u-sam", role: "staff", email: "sam@example.tn" },
  ];
  mocks.run.mockReset().mockResolvedValue({});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("removing a team member", () => {
  it("only offers Remove for a staff member, not for the owner (yourself)", () => {
    render(<TeamPage />);
    expect(screen.getAllByRole("button", { name: "Remove" })).toHaveLength(1);
  });

  it("asks first, naming the member, and nothing is removed until it is confirmed", async () => {
    render(<TeamPage />);
    await userEvent.click(removeButton());

    expect(dialog()).toHaveAccessibleDescription("Remove sam@example.tn from the team? They lose access right away.");
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it("Cancel removes nobody and puts focus back on the Remove button", async () => {
    render(<TeamPage />);
    await userEvent.click(removeButton());
    await userEvent.click(within(dialog()).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(removeButton()).toHaveFocus();
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it("removes that member once it is confirmed", async () => {
    render(<TeamPage />);
    await userEvent.click(removeButton());
    await userEvent.click(within(dialog()).getByRole("button", { name: "Remove" }));

    await waitFor(() => {
      expect(mocks.run).toHaveBeenCalledWith({ type: "member.remove", businessId: "b1", uid: "u-sam" });
    });
    expect(mocks.run).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows the error when the removal fails", async () => {
    mocks.run.mockRejectedValue(new Error("boom"));
    render(<TeamPage />);
    await userEvent.click(removeButton());
    await userEvent.click(within(dialog()).getByRole("button", { name: "Remove" }));

    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });
});
