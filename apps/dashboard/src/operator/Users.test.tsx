import type { OperatorUserView } from "@rdvia/shared";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Users } from "./Users";

// Operators see every account and the businesses it belongs to (ADR-0022).
const { run } = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock("../lib/firebase", () => ({ services: () => ({}) }));
vi.mock("../lib/api", async (importOriginal) => ({ ...(await importOriginal<object>()), run }));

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
        cmd.pageToken ? { users: [KARIM], nextPageToken: null } : { users: [YASMINE, OPS], nextPageToken: "page-2" },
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
    expect(ops.getByText("Operator")).toBeInTheDocument();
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
