import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as Api from "../lib/api";
import { confirmPopup, popup } from "../test/popup";
import { AccountPage } from "./AccountPage";

const mocks = vi.hoisted(() => {
  const state: unknown = { status: "signedOut" };
  // A member of no business: only "Delete my account" shows.
  const business: Record<string, unknown> = { businessId: null, business: null, role: null };
  const members: { id: string; role: string; email: string | null }[] = [];
  return {
    auth: { state, signOut: vi.fn(), refreshRoles: vi.fn(), confirmPassword: vi.fn(), confirmWithGoogle: vi.fn() },
    run: vi.fn(),
    navigate: vi.fn(),
    leaveSupport: vi.fn(),
    business,
    members,
  };
});
vi.mock("../auth/AuthProvider", () => ({ useAuth: () => mocks.auth }));
vi.mock("../business/BusinessProvider", () => ({
  useBusiness: () => ({ leaveSupport: mocks.leaveSupport, ...mocks.business }),
}));
vi.mock("react-router", async (original) => ({ ...(await original<object>()), useNavigate: () => mocks.navigate }));
// The owner's cards list the team: none unless a test adds members.
vi.mock("../lib/firebase", () => ({ services: () => ({ db: {} }) }));
vi.mock("../lib/live", () => ({ useLiveQuery: () => ({ data: mocks.members, error: null }) }));
vi.mock("firebase/firestore", () => ({ collection: vi.fn(), orderBy: vi.fn(), query: vi.fn() }));
vi.mock("../lib/api", async (original) => ({ ...(await original<typeof Api>()), run: mocks.run }));

const signedIn = (...providers: string[]) => ({
  status: "signedIn",
  user: { uid: "op1", email: "amina@example.tn", providerData: providers.map((providerId) => ({ providerId })) },
  roles: {},
});
const deleteButton = () => screen.getByRole("button", { name: "Delete my account" });

beforeEach(() => {
  mocks.auth.confirmPassword.mockReset().mockResolvedValue(undefined);
  mocks.auth.confirmWithGoogle.mockReset().mockResolvedValue(true);
  mocks.auth.signOut.mockReset().mockResolvedValue(undefined);
  mocks.run.mockReset().mockResolvedValue({});
  mocks.navigate.mockReset();
  mocks.leaveSupport.mockReset();
  mocks.members = [];
  mocks.business = { businessId: null, business: null, role: null };
  vi.spyOn(window, "alert").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("what the page offers", () => {
  const OWNED = { businessId: "b1", business: { name: "Salon Yasmine" }, role: "owner" };
  const heading = (name: string) => screen.queryByRole("heading", { name });

  it("lets the owner transfer or delete the business", () => {
    mocks.auth.state = signedIn("password");
    mocks.business = OWNED;
    render(<AccountPage />);
    expect(heading("Transfer the business")).toBeInTheDocument();
    expect(heading("Delete the business")).toBeInTheDocument();
  });

  it("lets a super admin working in the business transfer or delete it, not their own account (ADR-0023)", () => {
    mocks.auth.state = signedIn("password");
    mocks.business = { ...OWNED, support: SUPPORT };
    render(<AccountPage />);
    expect(
      screen.getByText("You are working in Salon Yasmine as Rdvia support: these actions change it for its owner."),
    ).toBeInTheDocument();
    expect(heading("Transfer the business")).toBeInTheDocument();
    expect(heading("Delete the business")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete my account" })).not.toBeInTheDocument();
  });
});

const SUPPORT = { uid: "op1", businessId: "b1", name: "Salon Yasmine", expiresAt: Date.now() + 3_600_000 };

describe("a super admin working in a business (ADR-0023)", () => {
  const OPENED = { businessId: "b1", business: { name: "Salon Yasmine" }, role: "owner", support: SUPPORT };

  it("hands it over on the owner's behalf and says so", async () => {
    mocks.auth.state = signedIn("google.com");
    mocks.business = OPENED;
    mocks.members = [
      { id: "owner1", role: "owner", email: "owner@example.tn" },
      { id: "s1", role: "staff", email: "sami@example.tn" },
      // The super admin joined the team: never offered as the new owner.
      { id: "op1", role: "staff", email: "amina@example.tn" },
    ];
    render(<AccountPage />);
    expect(screen.queryByRole("option", { name: "amina@example.tn" })).not.toBeInTheDocument();
    expect(
      screen.getByText(
        "Give ownership to a staff member. They get every owner right; the current owner stays on the team as staff.",
      ),
    ).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText("New owner"), "s1");
    await userEvent.click(screen.getByRole("button", { name: "Transfer ownership" }));
    const asked = await popup();
    expect(asked.text).toContain("Make sami@example.tn the owner of Salon Yasmine? The current owner becomes staff.");
    await asked.confirm();
    expect(await screen.findByText("sami@example.tn is now the owner of Salon Yasmine.")).toBeInTheDocument();
    expect(mocks.run).toHaveBeenCalledWith({ type: "business.transferOwnership", businessId: "b1", uid: "s1" });
    // The super admin's own roles did not change.
    expect(mocks.auth.refreshRoles).not.toHaveBeenCalled();
  });

  it("deletes it, then goes back to the Super admin page, which says so", async () => {
    mocks.auth.state = signedIn("google.com");
    mocks.business = OPENED;
    render(<AccountPage />);
    await userEvent.type(screen.getByLabelText("Type the business name to confirm"), "Salon Yasmine");
    await userEvent.click(screen.getByRole("button", { name: "Delete the business" }));
    const asked = await popup();
    expect(asked.text).toContain("Deletes Salon Yasmine and everything in it");
    await asked.confirm();
    await waitFor(() => {
      expect(mocks.navigate).toHaveBeenCalledWith("/operator");
    });
    expect(mocks.run).toHaveBeenCalledWith({ type: "business.delete", businessId: "b1", confirmName: "Salon Yasmine" });
    expect(mocks.leaveSupport).toHaveBeenCalledWith({
      name: "Salon Yasmine",
      reason: "deleted",
      expiresAt: expect.any(Number) as number,
    });
    expect(mocks.auth.refreshRoles).not.toHaveBeenCalled();
  });
});

describe("confirming a destructive action", () => {
  it("asks for the password in the popup when the account has one", async () => {
    mocks.auth.state = signedIn("password");
    render(<AccountPage />);
    // Nothing to fill in on the page: one click opens the popup, which asks for everything.
    expect(screen.queryByLabelText("Your password")).not.toBeInTheDocument();
    await userEvent.click(deleteButton());
    const asked = await popup();
    expect(within(asked.dialog).getByLabelText("Your password")).toHaveFocus();
    await asked.confirmWith("correct horse");
    await waitFor(() => {
      expect(mocks.run).toHaveBeenCalledWith({ type: "account.delete" });
    });
    expect(mocks.auth.confirmPassword).toHaveBeenCalledWith("correct horse");
    expect(mocks.auth.confirmWithGoogle).not.toHaveBeenCalled();
  });

  it("keeps the popup open on an empty or wrong password, back on the field", async () => {
    mocks.auth.state = signedIn("password");
    mocks.auth.confirmPassword.mockRejectedValueOnce(
      Object.assign(new Error("wrong"), { code: "auth/wrong-password" }),
    );
    render(<AccountPage />);
    await userEvent.click(deleteButton());
    const asked = await popup();
    await asked.confirm();
    expect(within(asked.dialog).getByText("Enter your password.")).toBeInTheDocument();
    expect(mocks.auth.confirmPassword).not.toHaveBeenCalled();
    await asked.confirmWith("oops");
    expect(await within(asked.dialog).findByText("Wrong password.")).toBeInTheDocument();
    const field = within(asked.dialog).getByLabelText("Your password");
    expect(field).toHaveFocus();
    expect(mocks.run).not.toHaveBeenCalled();
    await userEvent.clear(field);
    await asked.confirmWith("correct horse");
    await waitFor(() => {
      expect(mocks.run).toHaveBeenCalledWith({ type: "account.delete" });
    });
  });

  it("confirms with Google when the account has no password", async () => {
    mocks.auth.state = signedIn("google.com");
    render(<AccountPage />);
    await userEvent.click(deleteButton());
    const asked = await popup();
    expect(within(asked.dialog).queryByLabelText("Your password")).not.toBeInTheDocument();
    expect(within(asked.dialog).getByText("To confirm, you'll sign in with Google again.")).toBeInTheDocument();
    await asked.confirm();
    await waitFor(() => {
      expect(mocks.run).toHaveBeenCalledWith({ type: "account.delete" });
    });
    expect(mocks.auth.confirmWithGoogle).toHaveBeenCalledOnce();
    expect(mocks.auth.confirmPassword).not.toHaveBeenCalled();
  });

  it("does nothing when the Google window is closed", async () => {
    mocks.auth.state = signedIn("google.com");
    mocks.auth.confirmWithGoogle.mockResolvedValue(false);
    render(<AccountPage />);
    await userEvent.click(deleteButton());
    const asked = await popup();
    await asked.confirm();
    // The popup stays open, without a message, to try again or cancel.
    await waitFor(() => {
      expect(asked.dialog.querySelector("[aria-busy]")).toBeNull();
    });
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(mocks.run).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("names the right account when another Google account was picked", async () => {
    mocks.auth.state = signedIn("google.com");
    mocks.auth.confirmWithGoogle.mockRejectedValue(
      Object.assign(new Error("mismatch"), { code: "auth/user-mismatch" }),
    );
    render(<AccountPage />);
    await userEvent.click(deleteButton());
    await confirmPopup();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That's a different Google account. Choose amina@example.tn in the Google window.",
    );
    expect(mocks.run).not.toHaveBeenCalled();
  });
});
