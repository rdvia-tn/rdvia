import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProfilePage } from "./ProfilePage";

const mocks = vi.hoisted(() => ({
  user: {
    displayName: null as string | null,
    email: "amina@example.tn",
    providerData: [{ providerId: "password" }],
    metadata: { creationTime: "Tue, 01 Dec 2026 09:00:00 GMT", lastSignInTime: "Thu, 17 Dec 2026 10:00:00 GMT" },
  },
  platformAdmin: false,
  noBusiness: false,
  business: { name: "Salon Yasmine" },
  role: "owner",
  updateName: vi.fn(),
  changePassword: vi.fn(),
  signOut: vi.fn(() => Promise.resolve()),
  setLanguage: vi.fn(() => Promise.resolve()),
}));
vi.mock("../auth/AuthProvider", () => ({
  useAuth: () => ({
    state: { status: "signedIn", user: mocks.user, platformAdmin: mocks.platformAdmin },
    updateName: mocks.updateName,
    changePassword: mocks.changePassword,
    signOut: mocks.signOut,
  }),
}));
vi.mock("../business/BusinessProvider", () => ({
  useBusiness: () => (mocks.noBusiness ? {} : { business: mocks.business, role: mocks.role }),
}));
vi.mock("../i18n", () => ({ setLanguage: mocks.setLanguage }));

const open = () =>
  render(
    <MemoryRouter>
      <ProfilePage />
    </MemoryRouter>,
  );
const type = (label: string, text: string) => userEvent.type(screen.getByLabelText(label), text);

describe("ProfilePage", () => {
  beforeEach(() => {
    mocks.user.displayName = null;
    mocks.user.providerData = [{ providerId: "password" }];
    mocks.platformAdmin = false;
    mocks.noBusiness = false;
    mocks.updateName.mockReset().mockResolvedValue(undefined);
    mocks.changePassword.mockReset().mockResolvedValue(undefined);
    mocks.signOut.mockClear();
    mocks.setLanguage.mockClear();
  });

  describe("identity", () => {
    it("says who is signed in, their role and when the account was created and last used", () => {
      mocks.user.displayName = "Amina Trabelsi";
      open();
      const identity = within(screen.getByRole("region", { name: "Your account" }));
      expect(identity.getByText("Amina Trabelsi")).toBeInTheDocument();
      expect(identity.getByText("amina@example.tn")).toBeInTheDocument();
      expect(identity.getByText("Owner")).toBeInTheDocument();
      expect(identity.getByText("Owner of Salon Yasmine")).toBeInTheDocument();
      expect(identity.getByText("December 1, 2026")).toBeInTheDocument();
      expect(identity.getByText("December 17, 2026")).toBeInTheDocument();
    });

    it("shows the email as the name until a name is given", () => {
      open();
      const identity = within(screen.getByRole("region", { name: "Your account" }));
      expect(identity.getAllByText("amina@example.tn")).toHaveLength(1);
    });

    it("leaves the role out for an account with no business yet, and marks a Rdvia operator", () => {
      mocks.noBusiness = true;
      mocks.platformAdmin = true;
      open();
      const identity = within(screen.getByRole("region", { name: "Your account" }));
      expect(identity.queryByText("Role")).not.toBeInTheDocument();
      expect(identity.getByText("Super admin")).toBeInTheDocument();
    });
  });

  describe("name", () => {
    it("saves the name, trimmed, and says so", async () => {
      open();
      const save = screen.getByRole("button", { name: "Save name" });
      expect(save).toBeDisabled(); // nothing to save yet
      await type("Name", "  Amina   Trabelsi ");
      await userEvent.click(save);
      expect(mocks.updateName).toHaveBeenCalledWith("Amina Trabelsi");
    });

    it("says when the name could not be saved", async () => {
      mocks.updateName.mockRejectedValue({ code: "auth/network-request-failed" });
      open();
      await type("Name", "Amina");
      await userEvent.click(screen.getByRole("button", { name: "Save name" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("No connection. Check your internet and try again.");
    });
  });

  describe("password", () => {
    const fill = async (current: string, next: string, repeated: string) => {
      await type("Current password", current);
      await type("New password", next);
      await type("Repeat the new password", repeated);
      await userEvent.click(screen.getByRole("button", { name: "Change password" }));
    };

    it("changes the password, empties the form and says what happens next", async () => {
      open();
      await fill("old-secret", "new-secret-1", "new-secret-1");
      expect(mocks.changePassword).toHaveBeenCalledWith("old-secret", "new-secret-1");
      expect(
        await screen.findByText("Password changed. Your other devices will ask you to sign in again."),
      ).toBeInTheDocument();
      expect(screen.getByLabelText("Current password")).toHaveValue("");
    });

    it("asks for 8 characters, before sending anything", async () => {
      open();
      await fill("old-secret", "short", "short");
      expect(screen.getByLabelText("New password")).toHaveAccessibleDescription("Use at least 8 characters.");
      expect(mocks.changePassword).not.toHaveBeenCalled();
    });

    it("asks for the same new password twice", async () => {
      open();
      await fill("old-secret", "new-secret-1", "new-secret-2");
      expect(screen.getByLabelText("Repeat the new password")).toHaveAccessibleDescription(
        "The two new passwords are different. Type the same one twice.",
      );
      expect(mocks.changePassword).not.toHaveBeenCalled();
    });

    it("refuses the current password as the new one", async () => {
      open();
      await fill("old-secret", "old-secret", "old-secret");
      expect(screen.getByLabelText("New password")).toHaveAccessibleDescription(
        "This is your current password. Choose a different one.",
      );
      expect(mocks.changePassword).not.toHaveBeenCalled();
    });

    it("says when the current password is wrong, and keeps what was typed", async () => {
      mocks.changePassword.mockRejectedValue({ code: "auth/invalid-credential" });
      open();
      await fill("not-it", "new-secret-1", "new-secret-1");
      await waitFor(() => {
        expect(screen.getByLabelText("Current password")).toHaveAccessibleDescription(
          "That is not your current password. Check it and try again.",
        );
      });
      expect(screen.getByLabelText("New password")).toHaveValue("new-secret-1");
    });

    it("has no password form for an account that signs in with Google, and says why", () => {
      mocks.user.providerData = [{ providerId: "google.com" }];
      open();
      expect(screen.queryByLabelText("Current password")).not.toBeInTheDocument();
      expect(screen.getByText("You sign in with Google, so there is no password to change here.")).toBeInTheDocument();
      expect(screen.getByText("Google")).toBeInTheDocument();
    });
  });

  it("changes the language of the app", async () => {
    open();
    expect(screen.getByRole("radio", { name: "English" })).toBeChecked();
    await userEvent.click(screen.getByRole("radio", { name: "العربية" }));
    expect(mocks.setLanguage).toHaveBeenCalledWith("ar");
  });

  it("leads to the account page, with what an owner can do there, and signs out", async () => {
    open();
    expect(screen.getByText("Transfer or delete Salon Yasmine, or delete your account.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Manage account" })).toHaveAttribute("href", "/account");
    await userEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(mocks.signOut).toHaveBeenCalledOnce();
  });
});
