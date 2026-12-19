import type { OperatorUserView } from "@rdvia/shared";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { confirmPopup, popup } from "../test/popup";
import { Users } from "./Users";

// Super admins see every account and the businesses it belongs to (ADR-0022), and manage it (ADR-0023).
const { run, auth, emailPasswordReset } = vi.hoisted(() => ({
  run: vi.fn(),
  emailPasswordReset: vi.fn(),
  auth: {
    // The super admin signed in, with Google: deleting confirms with Google again.
    state: {
      status: "signedIn",
      user: { uid: "me", email: "me@example.test", providerData: [{ providerId: "google.com" }] },
    },
    confirmPassword: vi.fn(),
    confirmWithGoogle: vi.fn(),
  },
}));
vi.mock("../lib/firebase", () => ({ services: () => ({}) }));
vi.mock("../lib/api", async (importOriginal) => ({ ...(await importOriginal<object>()), run }));
vi.mock("../auth/AuthProvider", () => ({ useAuth: () => auth }));
vi.mock("./passwordReset", () => ({ emailPasswordReset }));

const user = (over: Partial<OperatorUserView>): OperatorUserView => ({
  uid: "u1",
  email: "yasmine@example.test",
  name: "Yasmine Ben Salah",
  providers: ["password"],
  createdAt: "2026-12-01T09:00:00.000Z",
  lastSignInAt: "2026-12-17T09:00:00.000Z",
  disabled: false,
  operator: false,
  memberships: [{ businessId: "b1", role: "owner" }],
  ...over,
});
const YASMINE = user({});
const OPS = user({
  uid: "u2",
  email: "ops@example.test",
  name: null,
  providers: ["google.com"],
  lastSignInAt: null,
  operator: true,
  memberships: [],
});
const KARIM = user({
  uid: "u3",
  email: "karim@example.test",
  name: "Karim",
  memberships: [
    { businessId: "b1", role: "staff" },
    { businessId: "gone", role: "staff" },
  ],
});
const ME = user({ uid: "me", email: "me@example.test", name: "Me", operator: true, memberships: [] });
const LINA = user({
  uid: "u4",
  email: "lina@example.test",
  name: "Lina",
  memberships: [{ businessId: "b1", role: "staff" }],
});
const NAMES = new Map([["b1", "Salon Yasmine"]]);

const row = (text: string) => {
  const item = screen.getByText(text).closest("li");
  if (!item) throw new Error(`no row for ${text}`);
  return within(item);
};
/** The label of one membership: the business name and the role, in one badge. */
const membership = (inRow: ReturnType<typeof row>, business: string) => inRow.getByText(business).parentElement;

describe("Users", () => {
  beforeEach(() => {
    run.mockReset();
    run.mockImplementation((cmd: { pageToken?: string }) =>
      Promise.resolve(
        cmd.pageToken
          ? { users: [KARIM], nextPageToken: null }
          : { users: [YASMINE, OPS, ME, LINA], nextPageToken: "page-2" },
      ),
    );
  });

  it("lists accounts with how they sign in and where they belong", async () => {
    render(<Users businessNames={NAMES} />);
    await screen.findByText("Yasmine Ben Salah");
    const yasmine = row("Yasmine Ben Salah");
    expect(yasmine.getByText("yasmine@example.test")).toBeInTheDocument();
    expect(yasmine.getByText(/^Email and password · Created .* · Last sign-in/)).toBeInTheDocument();
    expect(membership(yasmine, "Salon Yasmine")).toHaveTextContent("Salon Yasmine · Owner");

    // No name: the email stands for it. An operator who belongs to no business.
    const ops = row("ops@example.test");
    expect(ops.getByText("Super admin")).toBeInTheDocument();
    expect(ops.getByText(/^Google · Created .* · Never signed in$/)).toBeInTheDocument();
    expect(ops.getByText("No business")).toBeInTheDocument();
  });

  it("loads the next page on demand, and shows the id of a business it cannot name", async () => {
    render(<Users businessNames={NAMES} />);
    await userEvent.click(await screen.findByRole("button", { name: "Show more" }));
    expect(run).toHaveBeenLastCalledWith({ type: "operator.listUsers", pageToken: "page-2" });
    await screen.findByText("Karim");
    const karim = row("Karim");
    expect(membership(karim, "Salon Yasmine")).toHaveTextContent("Salon Yasmine · Staff");
    expect(membership(karim, "gone")).toHaveTextContent("gone · Staff");
    expect(screen.queryByRole("button", { name: "Show more" })).not.toBeInTheDocument();
  });

  it("searches by name, email or business", async () => {
    render(<Users businessNames={NAMES} />);
    const search = await screen.findByLabelText("Search by name, email or business");
    await userEvent.type(search, "salon");
    expect(screen.getByText("Yasmine Ben Salah")).toBeInTheDocument();
    expect(screen.queryByText("ops@example.test")).not.toBeInTheDocument();

    await userEvent.clear(search);
    await userEvent.type(search, "nobody");
    expect(screen.getByText("No account matches.")).toBeInTheDocument();
  });

  it("shows why the list could not load", async () => {
    run.mockRejectedValue(new Error("down"));
    render(<Users businessNames={NAMES} />);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });
});

describe("managing an account (ADR-0023)", () => {
  beforeEach(() => {
    run.mockReset();
    run.mockImplementation((cmd: { type: string }) =>
      Promise.resolve(
        cmd.type === "operator.listUsers" ? { users: [YASMINE, OPS, ME, LINA], nextPageToken: null } : { ok: true },
      ),
    );
    auth.confirmWithGoogle.mockReset().mockResolvedValue(true);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const manage = async (name: string) => {
    await screen.findByText(name);
    const inRow = row(name);
    const button = inRow.getByRole("button", { name: "Manage" });
    await userEvent.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    return inRow;
  };

  it("never offers it on the super admin's own account", async () => {
    render(<Users businessNames={NAMES} />);
    await screen.findByText("Me");
    expect(row("Me").getByText("You")).toBeInTheDocument();
    expect(row("Me").queryByRole("button", { name: "Manage" })).not.toBeInTheDocument();
  });

  it("makes an account a super admin, after asking", async () => {
    render(<Users businessNames={NAMES} />);
    const lina = await manage("Lina");
    await userEvent.click(lina.getByRole("button", { name: "Make super admin" }));
    // Asked in a popup of the page, which names the action and the account.
    const asked = await popup();
    expect(asked.title).toBe("Make super admin");
    expect(asked.text).toContain(
      "Make lina@example.test a super admin? They will see every business and every account, and can open any business.",
    );
    expect(asked.confirmLabel).toBe("Make super admin");
    await asked.confirm();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(
      await lina.findByText("lina@example.test is now a super admin. They see it after signing in again."),
    ).toBeInTheDocument();
    // Like the server, after confirming who is at the keyboard (ADR-0023).
    expect(auth.confirmWithGoogle).toHaveBeenCalledOnce();
    expect(run).toHaveBeenCalledWith({ type: "operator.setPlatformAdmin", uid: "u4", admin: true });
    expect(lina.getByText("Super admin", { selector: "span" })).toBeInTheDocument();
    expect(lina.getByRole("button", { name: "Remove super admin" })).toBeInTheDocument();
  });

  it("does nothing when the question is answered no, and puts focus back on the button", async () => {
    render(<Users businessNames={NAMES} />);
    const lina = await manage("Lina");
    const button = lina.getByRole("button", { name: "Make super admin" });
    await userEvent.click(button);
    await (await popup()).cancel();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(button).toHaveFocus();
    expect(auth.confirmWithGoogle).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalledWith(expect.objectContaining({ type: "operator.setPlatformAdmin" }));
  });

  it("blocks and unblocks, asking each time", async () => {
    render(<Users businessNames={NAMES} />);
    const lina = await manage("Lina");
    await userEvent.click(lina.getByRole("button", { name: "Block" }));
    const blocking = await popup();
    expect(blocking.text).toContain("Block lina@example.test? They can't sign in until you unblock them.");
    await blocking.confirm();
    expect(await lina.findByText("lina@example.test is blocked.")).toBeInTheDocument();
    expect(lina.getByText("Blocked")).toBeInTheDocument();
    expect(auth.confirmWithGoogle).toHaveBeenCalledOnce();

    await userEvent.click(lina.getByRole("button", { name: "Unblock" }));
    const unblocking = await popup();
    expect(unblocking.text).toContain("Unblock lina@example.test? They can sign in again right away.");
    await unblocking.confirm();
    expect(run).toHaveBeenLastCalledWith({ type: "operator.setAccountDisabled", uid: "u4", disabled: false });
    expect(await lina.findByText("lina@example.test can sign in again.")).toBeInTheDocument();
  });

  it("deletes an account after asking and a Google confirmation, and takes it off the list", async () => {
    render(<Users businessNames={NAMES} />);
    const lina = await manage("Lina");
    expect(
      lina.getByText("Deletes the sign-in and removes the person from every team. This cannot be undone."),
    ).toBeInTheDocument();
    await userEvent.click(lina.getByRole("button", { name: "Delete the account" }));
    const asked = await popup();
    expect(asked.text).toContain("Delete the account of lina@example.test? This cannot be undone.");
    // A destructive question starts on Cancel.
    expect(within(asked.dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();
    await asked.confirm();
    expect(await screen.findByText("The account of lina@example.test was deleted.")).toBeInTheDocument();
    expect(auth.confirmWithGoogle).toHaveBeenCalledOnce();
    expect(run).toHaveBeenCalledWith({ type: "operator.deleteAccount", uid: "u4" });
    expect(screen.queryByText("Lina")).not.toBeInTheDocument();
    // The row took keyboard focus with it: it moves to the message (WCAG 2.4.3).
    expect(document.activeElement).toContainElement(screen.getByText("The account of lina@example.test was deleted."));
  });

  it("asks a super admin with a password for it in the popup of each action", async () => {
    const google = auth.state.user.providerData;
    auth.state.user.providerData = [{ providerId: "password" }];
    auth.confirmPassword.mockReset().mockResolvedValue(undefined);
    try {
      render(<Users businessNames={NAMES} />);
      const lina = await manage("Lina");
      expect(lina.queryByLabelText("Your password")).not.toBeInTheDocument();
      await userEvent.click(lina.getByRole("button", { name: "Block" }));
      await (await popup()).confirmWith("secret123");
      expect(await lina.findByText("lina@example.test is blocked.")).toBeInTheDocument();
      expect(auth.confirmPassword).toHaveBeenCalledWith("secret123");
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      // Asked again for the next action, in a fresh popup.
      await userEvent.click(lina.getByRole("button", { name: "Unblock" }));
      const next = await popup();
      expect(within(next.dialog).getByLabelText("Your password")).toHaveValue("");
      await next.cancel();
    } finally {
      auth.state.user.providerData = google;
    }
  });

  it("keeps focus in the panel when the button used goes away", async () => {
    const blockedAdmin = user({
      uid: "u5",
      email: "rania@example.test",
      name: "Rania",
      operator: true,
      disabled: true,
    });
    run.mockImplementation((cmd: { type: string }) =>
      Promise.resolve(
        cmd.type === "operator.listUsers" ? { users: [blockedAdmin], nextPageToken: null } : { ok: true },
      ),
    );
    render(<Users businessNames={NAMES} />);
    const rania = await manage("Rania");
    await userEvent.click(rania.getByRole("button", { name: "Unblock" }));
    await confirmPopup();
    expect(await rania.findByText("rania@example.test can sign in again.")).toBeInTheDocument();
    expect(rania.queryByRole("button", { name: "Unblock" })).not.toBeInTheDocument();
    expect(document.getElementById("manage-u5")).toContainElement(document.activeElement as HTMLElement);
  });

  it("says why an owner or a super admin cannot be deleted or blocked yet", async () => {
    render(<Users businessNames={NAMES} />);
    const yasmine = await manage("Yasmine Ben Salah");
    expect(
      yasmine.getByText(
        "This account owns a business. Open the business, then go to Account to hand it over or delete it first.",
      ),
    ).toBeInTheDocument();
    expect(yasmine.queryByRole("button", { name: "Delete the account" })).not.toBeInTheDocument();

    const ops = await manage("ops@example.test");
    expect(ops.getAllByText("Remove the super admin role first.")).toHaveLength(3);
    expect(ops.queryByRole("button", { name: "Block" })).not.toBeInTheDocument();
    expect(ops.queryByRole("button", { name: "Send reset link" })).not.toBeInTheDocument();
    expect(ops.queryByLabelText("New password")).not.toBeInTheDocument();
    expect(ops.queryByRole("button", { name: "Delete the account" })).not.toBeInTheDocument();
    expect(ops.getByRole("button", { name: "Remove super admin" })).toBeInTheDocument();
  });

  it("shows what the server refused", async () => {
    run.mockImplementation((cmd: { type: string }) =>
      cmd.type === "operator.listUsers"
        ? Promise.resolve({ users: [LINA], nextPageToken: null })
        : Promise.reject(new Error("down")),
    );
    render(<Users businessNames={NAMES} />);
    const lina = await manage("Lina");
    await userEvent.click(lina.getByRole("button", { name: "Block" }));
    await confirmPopup();
    expect(await lina.findByRole("alert")).toBeInTheDocument();
    expect(lina.queryByText("Blocked")).not.toBeInTheDocument();
  });

  it("sends a password reset link after asking, through the server first", async () => {
    emailPasswordReset.mockReset().mockResolvedValue(undefined);
    run.mockImplementation((cmd: { type: string }) =>
      Promise.resolve(
        cmd.type === "operator.listUsers"
          ? { users: [LINA], nextPageToken: null }
          : { ok: true, email: "lina@example.test" },
      ),
    );
    render(<Users businessNames={NAMES} />);
    const lina = await manage("Lina");
    await userEvent.click(lina.getByRole("button", { name: "Send reset link" }));
    const asked = await popup();
    expect(asked.text).toContain("Email a password reset link to lina@example.test?");
    await asked.confirm();
    expect(
      await lina.findByText(
        "A reset link was sent to lina@example.test. It can take a few minutes and may land in spam.",
      ),
    ).toBeInTheDocument();
    expect(run).toHaveBeenCalledWith({ type: "operator.sendPasswordReset", uid: "u4" });
    expect(emailPasswordReset).toHaveBeenCalledWith("lina@example.test");
    expect(auth.confirmWithGoogle).toHaveBeenCalledOnce();
  });

  it("sets a new password: too short is refused on the spot, otherwise asked and sent", async () => {
    run.mockImplementation((cmd: { type: string }) =>
      Promise.resolve(cmd.type === "operator.listUsers" ? { users: [LINA], nextPageToken: null } : { ok: true }),
    );
    render(<Users businessNames={NAMES} />);
    const lina = await manage("Lina");
    const field = lina.getByLabelText("New password");
    // Shown as typed, so a typo can be seen before the person is given it.
    expect(field).toHaveAttribute("type", "text");
    await userEvent.type(field, "short");
    await userEvent.click(lina.getByRole("button", { name: "Set password" }));
    expect(lina.getByText("Use at least 8 characters.")).toBeInTheDocument();
    expect(field).toHaveFocus();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

    await userEvent.type(field, "-and-long");
    await userEvent.click(lina.getByRole("button", { name: "Set password" }));
    const asked = await popup();
    expect(asked.text).toContain("Set this new password for lina@example.test?");
    await asked.confirm();
    expect(
      await lina.findByText("The password of lina@example.test was changed. Give it to them privately."),
    ).toBeInTheDocument();
    expect(run).toHaveBeenCalledWith({ type: "operator.setPassword", uid: "u4", password: "short-and-long" });
    // Still there to read out or copy after it is set.
    expect(field).toHaveValue("short-and-long");
  });

  it("offers no password action to an account without an email address", async () => {
    const noEmail = user({ uid: "u6", email: null, name: "Sami", providers: ["phone"], memberships: [] });
    run.mockImplementation(() => Promise.resolve({ users: [noEmail], nextPageToken: null }));
    render(<Users businessNames={NAMES} />);
    const sami = await manage("Sami");
    expect(sami.getByText("This account has no email address, so it has no password to reset.")).toBeInTheDocument();
    expect(sami.queryByRole("button", { name: "Send reset link" })).not.toBeInTheDocument();
    expect(sami.queryByLabelText("New password")).not.toBeInTheDocument();
  });
});
