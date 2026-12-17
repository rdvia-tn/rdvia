import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as Api from "../lib/api";
import { AccountPage } from "./AccountPage";

const mocks = vi.hoisted(() => {
  const state: unknown = { status: "signedOut" };
  return {
    auth: { state, signOut: vi.fn(), refreshRoles: vi.fn(), confirmPassword: vi.fn(), confirmWithGoogle: vi.fn() },
    run: vi.fn(),
  };
});
vi.mock("../auth/AuthProvider", () => ({ useAuth: () => mocks.auth }));
// A member of no business: only "Delete my account" shows.
vi.mock("../business/BusinessProvider", () => ({
  useBusiness: () => ({ businessId: null, business: null, role: null }),
}));
vi.mock("../lib/api", async (original) => ({ ...(await original<typeof Api>()), run: mocks.run }));

const signedIn = (...providers: string[]) => ({
  status: "signedIn",
  user: { email: "amina@example.tn", providerData: providers.map((providerId) => ({ providerId })) },
  roles: {},
});
const deleteButton = () => screen.getByRole("button", { name: "Delete my account" });

beforeEach(() => {
  mocks.auth.confirmPassword.mockReset().mockResolvedValue(undefined);
  mocks.auth.confirmWithGoogle.mockReset().mockResolvedValue(true);
  mocks.auth.signOut.mockReset().mockResolvedValue(undefined);
  mocks.run.mockReset().mockResolvedValue({});
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.spyOn(window, "alert").mockImplementation(() => undefined);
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
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That's a different Google account. Choose amina@example.tn in the Google window.",
    );
    expect(mocks.run).not.toHaveBeenCalled();
  });
});
