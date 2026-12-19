import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { popup } from "../test/popup";
import { AccountRequests } from "./AccountRequests";

// Operators approve or reject new accounts (ADR-0019).
const { run } = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock("../lib/firebase", () => ({ services: () => ({}) }));
vi.mock("../lib/api", async (importOriginal) => ({ ...(await importOriginal<object>()), run }));

const PENDING = {
  uid: "u1",
  email: "new.owner@example.test",
  providers: ["google.com"],
  requestedAt: "2026-12-15T10:00:00.000Z",
};

/** The api as the operator sees it: one pending account until it is decided. */
function api() {
  let pending = [PENDING];
  run.mockImplementation((cmd: { type: string; decision?: string }) => {
    if (cmd.type === "accountRequest.list") return Promise.resolve({ requests: pending });
    pending = [];
    return Promise.resolve({ ok: true, status: cmd.decision === "approve" ? "approved" : "rejected" });
  });
}

describe("AccountRequests", () => {
  beforeEach(() => {
    run.mockReset();
    api();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("lists the waiting accounts with how they signed up", async () => {
    render(<AccountRequests />);
    expect(await screen.findByText("new.owner@example.test")).toBeInTheDocument();
    expect(screen.getByText(/Google · Asked on/)).toBeInTheDocument();
  });

  it("approves an account, then shows the list without it", async () => {
    render(<AccountRequests />);
    await userEvent.click(await screen.findByRole("button", { name: "Approve" }));
    expect(run).toHaveBeenCalledWith({ type: "accountRequest.decide", uid: "u1", decision: "approve" });
    expect(await screen.findByText("new.owner@example.test can now set up a business.")).toBeInTheDocument();
    expect(screen.getByText("No account is waiting.")).toBeInTheDocument();
  });

  it("rejects only after the operator confirms", async () => {
    render(<AccountRequests />);
    const reject = await screen.findByRole("button", { name: "Reject" });

    await userEvent.click(reject);
    const first = await popup();
    expect(first.text).toContain("Reject new.owner@example.test? The account will not be able to set up a business.");
    await first.cancel();
    expect(run).not.toHaveBeenCalledWith(expect.objectContaining({ type: "accountRequest.decide" }));

    await userEvent.click(reject);
    await (await popup()).confirm();
    expect(run).toHaveBeenCalledWith({ type: "accountRequest.decide", uid: "u1", decision: "reject" });
    expect(await screen.findByText("new.owner@example.test was rejected.")).toBeInTheDocument();
  });
});
