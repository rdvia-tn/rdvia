import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type * as Firestore from "firebase/firestore";
import type * as Api from "../lib/api";
import { AccountPage } from "./AccountPage";

const mocks = vi.hoisted(() => {
  const state: unknown = { status: "signedOut" };
  const business: unknown = null;
  const members: unknown = undefined;
  return {
    auth: { state, signOut: vi.fn(), refreshRoles: vi.fn(), confirmPassword: vi.fn(), confirmWithGoogle: vi.fn() },
    business: { businessId: null as string | null, business, role: null as string | null },
    members,
    run: vi.fn(),
  };
});
vi.mock("../auth/AuthProvider", () => ({ useAuth: () => mocks.auth }));
vi.mock("../business/BusinessProvider", () => ({ useBusiness: () => mocks.business }));
vi.mock("../lib/api", async (original) => ({ ...(await original<typeof Api>()), run: mocks.run }));
// The owner's transfer card reads the team live: give it the members the test sets.
vi.mock("../lib/firebase", () => ({ services: () => ({ db: {} }) }));
vi.mock("../lib/live", () => ({ useLiveQuery: () => ({ data: mocks.members }) }));
vi.mock("firebase/firestore", async (original) => ({
  ...(await original<typeof Firestore>()),
  collection: () => ({}),
  query: () => ({}),
  orderBy: () => ({}),
}));

const signedIn = (...providers: string[]) => ({
  status: "signedIn",
  user: { email: "amina@example.tn", providerData: providers.map((providerId) => ({ providerId })) },
  roles: {},
});
const deleteButton = () => screen.getByRole("button", { name: "Delete my account" });
const confirmDialog = () => screen.getByRole("dialog", { name: "Delete my account" });
/** The confirm button of the dialog (the page behind has a button with the same name). */
const confirmDeletion = () =>
  userEvent.click(within(confirmDialog()).getByRole("button", { name: "Delete my account" }));

beforeAll(() => {
  // jsdom has no modal <dialog>: mark it open, which is what the browser does.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
});

beforeEach(() => {
  // A member of no business: only "Delete my account" shows.
  mocks.business.businessId = null;
  mocks.business.business = null;
  mocks.business.role = null;
  mocks.members = undefined;
  mocks.auth.confirmPassword.mockReset().mockResolvedValue(undefined);
  mocks.auth.confirmWithGoogle.mockReset().mockResolvedValue(true);
  mocks.auth.signOut.mockReset().mockResolvedValue(undefined);
  mocks.auth.refreshRoles.mockReset().mockResolvedValue(undefined);
  mocks.run.mockReset().mockResolvedValue({});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("confirming a destructive action", () => {
  it("asks for the password when the account has one", async () => {
    mocks.auth.state = signedIn("password");
    render(<AccountPage />);
    expect(deleteButton()).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Your password"), "correct horse");
    await userEvent.click(deleteButton());
    await confirmDeletion();
    await waitFor(() => {
      expect(mocks.run).toHaveBeenCalledWith({ type: "account.delete" });
    });
    expect(mocks.auth.confirmPassword).toHaveBeenCalledWith("correct horse");
    expect(mocks.auth.confirmWithGoogle).not.toHaveBeenCalled();
  });

  it("confirms with Google when the account has no password", async () => {
    mocks.auth.state = signedIn("google.com");
    render(<AccountPage />);
    expect(screen.queryByLabelText("Your password")).not.toBeInTheDocument();
    expect(screen.getByText("To confirm, you'll sign in with Google again.")).toBeInTheDocument();
    await userEvent.click(deleteButton());
    await confirmDeletion();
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
    await confirmDeletion();
    await waitFor(() => {
      expect(deleteButton()).toBeEnabled();
    });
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
    await confirmDeletion();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That's a different Google account. Choose amina@example.tn in the Google window.",
    );
    expect(mocks.run).not.toHaveBeenCalled();
  });
});

describe("deleting my account", () => {
  beforeEach(() => {
    mocks.auth.state = signedIn("google.com");
  });

  it("asks first: nothing happens until the dialog is confirmed, and Cancel leaves everything as it was", async () => {
    render(<AccountPage />);
    await userEvent.click(deleteButton());

    expect(confirmDialog()).toHaveAccessibleDescription("Delete your account? This cannot be undone.");
    expect(mocks.auth.confirmWithGoogle).not.toHaveBeenCalled();
    expect(mocks.run).not.toHaveBeenCalled();

    await userEvent.click(within(confirmDialog()).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(deleteButton()).toHaveFocus();
    expect(mocks.auth.confirmWithGoogle).not.toHaveBeenCalled();
    expect(mocks.run).not.toHaveBeenCalled();
    expect(mocks.auth.signOut).not.toHaveBeenCalled();
  });

  it("deletes after the confirmation and signs out only when the notice is closed", async () => {
    render(<AccountPage />);
    await userEvent.click(deleteButton());
    await confirmDeletion();

    const notice = await screen.findByRole("dialog", { name: "Account deleted" });
    expect(mocks.run).toHaveBeenCalledWith({ type: "account.delete" });
    expect(notice).toHaveAccessibleDescription("Your account was deleted.");
    expect(mocks.auth.signOut).not.toHaveBeenCalled(); // still on screen: the person reads it first

    await userEvent.click(within(notice).getByRole("button", { name: "Sign out" }));
    expect(mocks.auth.signOut).toHaveBeenCalledOnce();
  });

  it("signs out when the notice is dismissed with its close button", async () => {
    render(<AccountPage />);
    await userEvent.click(deleteButton());
    await confirmDeletion();
    const notice = await screen.findByRole("dialog", { name: "Account deleted" });

    await userEvent.click(within(notice).getByRole("button", { name: "Close" }));
    expect(mocks.auth.signOut).toHaveBeenCalledOnce();
  });

  it("signs out, once, when the page is left without closing the notice", async () => {
    const { unmount } = render(<AccountPage />);
    await userEvent.click(deleteButton());
    await confirmDeletion();
    await screen.findByRole("dialog", { name: "Account deleted" });
    expect(mocks.auth.signOut).not.toHaveBeenCalled();

    unmount();
    expect(mocks.auth.signOut).toHaveBeenCalledOnce();
  });

  it("does not sign out and shows the error when the deletion fails", async () => {
    mocks.run.mockRejectedValue(new Error("boom"));
    render(<AccountPage />);
    await userEvent.click(deleteButton());
    await confirmDeletion();

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Account deleted" })).not.toBeInTheDocument();
    expect(mocks.auth.signOut).not.toHaveBeenCalled();
  });
});

describe("transferring the business", () => {
  const sam = { id: "u-sam", role: "staff", email: "sam@example.tn" };

  beforeEach(() => {
    mocks.auth.state = signedIn("password");
    mocks.business.businessId = "b1";
    mocks.business.business = { name: "Salon Amel" };
    mocks.business.role = "owner";
    mocks.members = [{ id: "u-amina", role: "owner", email: "amina@example.tn" }, sam];
  });

  async function fillForm() {
    await userEvent.selectOptions(screen.getByLabelText("New owner"), "u-sam");
    // The owner page has a password field in each card: take the one in the transfer form.
    const form = screen.getByLabelText("New owner").closest("form");
    if (!form) throw new Error("transfer form not found");
    await userEvent.type(within(form).getByLabelText("Your password"), "correct horse");
    await userEvent.click(within(form).getByRole("button", { name: "Transfer ownership" }));
  }

  it("names the new owner and the business, and does nothing until confirmed", async () => {
    render(<AccountPage />);
    await fillForm();

    const dialog = screen.getByRole("dialog", { name: "Transfer the business" });
    expect(dialog).toHaveAccessibleDescription("Make sam@example.tn the owner of Salon Amel? You become staff.");
    expect(mocks.auth.confirmPassword).not.toHaveBeenCalled();
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it("Cancel keeps the form and changes nothing", async () => {
    render(<AccountPage />);
    await fillForm();
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Transfer ownership" })).toHaveFocus();
    expect(screen.getByLabelText("New owner")).toHaveValue("u-sam");
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it("transfers to the chosen member after the confirmation, then refreshes the token", async () => {
    render(<AccountPage />);
    await fillForm();
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Transfer ownership" }));

    await waitFor(() => {
      expect(mocks.run).toHaveBeenCalledWith({
        type: "business.transferOwnership",
        businessId: "b1",
        uid: "u-sam",
      });
    });
    expect(mocks.auth.confirmPassword).toHaveBeenCalledWith("correct horse");
    await waitFor(() => {
      expect(mocks.auth.refreshRoles).toHaveBeenCalledOnce();
    });
  });
});
