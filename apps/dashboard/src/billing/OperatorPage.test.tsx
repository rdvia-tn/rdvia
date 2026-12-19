import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OperatorPage } from "./OperatorPage";

// The operator page's own part: the businesses list, opening one with support access (ADR-0022) and reaching its
// billing. The account requests and the users list have their own tests.
const mocks = vi.hoisted(() => ({
  run: vi.fn(),
  enterSupport: vi.fn(),
  dismissSupportEnded: vi.fn(),
  supportEnded: null as { name: string; reason: "expired" | "lost" | "deleted"; expiresAt: number } | null,
}));
vi.mock("../lib/firebase", () => ({ services: () => ({}) }));
vi.mock("../lib/api", async (importOriginal) => ({ ...(await importOriginal<object>()), run: mocks.run }));
vi.mock("../business/BusinessProvider", () => ({
  useBusiness: () => ({
    enterSupport: mocks.enterSupport,
    supportEnded: mocks.supportEnded,
    dismissSupportEnded: mocks.dismissSupportEnded,
  }),
}));
vi.mock("./AccountRequests", () => ({ AccountRequests: () => null }));
vi.mock("../operator/Users", () => ({ Users: () => null }));

const SALON = {
  businessId: "b1",
  name: "Salon Yasmine",
  type: "salon",
  onboarded: true,
  createdAt: "2026-12-01T09:00:00.000Z",
  owner: { uid: "u1", email: "yasmine@example.test" },
  members: 2,
  subscription: { plan: "pro", status: "trialing", coveredUntil: "2026-12-31T09:00:00.000Z" },
};
const BILLING = {
  business: { name: "Salon Yasmine", ownerUid: "u1" },
  subscription: {
    plan: "pro",
    trialEndsAt: "2026-12-31T09:00:00.000Z",
    paidThrough: null,
    coveredUntil: "2026-12-31T09:00:00.000Z",
    openInvoiceId: null,
  },
  invoices: [],
};
const EXPIRES = "2026-12-18T15:30:00.000Z";

function show() {
  render(
    <MemoryRouter initialEntries={["/operator"]}>
      <Routes>
        <Route path="/operator" element={<OperatorPage />} />
        <Route path="/agenda" element={<h1>agenda page</h1>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("OperatorPage", () => {
  beforeEach(() => {
    mocks.enterSupport.mockReset();
    mocks.dismissSupportEnded.mockReset();
    mocks.supportEnded = null;
    mocks.run.mockReset();
    mocks.run.mockImplementation((cmd: { type: string }) => {
      if (cmd.type === "operator.listBusinesses") return Promise.resolve({ businesses: [SALON], truncated: false });
      if (cmd.type === "support.open") return Promise.resolve({ ok: true, expiresAt: EXPIRES });
      if (cmd.type === "billing.get") return Promise.resolve(BILLING);
      return Promise.reject(new Error(`unexpected ${cmd.type}`));
    });
    Element.prototype.scrollIntoView = vi.fn();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("opens a business only after the operator confirms, then shows its agenda", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    show();
    const open = await screen.findByRole("button", { name: "Open" });

    await userEvent.click(open);
    expect(confirm).toHaveBeenLastCalledWith(
      "Open Salon Yasmine? You will see its agenda, clients and messages for one hour. This is recorded.",
    );
    expect(mocks.run).not.toHaveBeenCalledWith(expect.objectContaining({ type: "support.open" }));

    await userEvent.click(open);
    expect(mocks.run).toHaveBeenCalledWith({ type: "support.open", businessId: "b1" });
    expect(mocks.enterSupport).toHaveBeenCalledWith("b1", "Salon Yasmine", Date.parse(EXPIRES));
    expect(await screen.findByRole("heading", { name: "agenda page" })).toBeInTheDocument();
  });

  it("stays on the page and says why when the business cannot be opened", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    mocks.run.mockImplementation((cmd: { type: string }) =>
      cmd.type === "operator.listBusinesses"
        ? Promise.resolve({ businesses: [SALON], truncated: false })
        : Promise.reject(Object.assign(new Error("denied"), { code: "functions/permission-denied" })),
    );
    show();
    await userEvent.click(await screen.findByRole("button", { name: "Open" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(mocks.enterSupport).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Open" })).toBeEnabled();
  });

  it("shows the billing of the business chosen in the list", async () => {
    show();
    await userEvent.click(await screen.findByRole("button", { name: "Billing" }));
    expect(mocks.run).toHaveBeenCalledWith({ type: "billing.get", businessId: "b1" });
    expect(await screen.findByText("Owner account: u1")).toBeInTheDocument();
    expect(screen.getByLabelText("Business id")).toHaveValue("b1");
    // Focus follows to the billing part, past the rest of the list (WCAG 2.4.3).
    expect(screen.getByRole("region", { name: "Plan and invoices of a business" })).toHaveFocus();
  });

  it("says when support access ended by itself, until the operator closes the notice", async () => {
    mocks.supportEnded = { name: "Salon Yasmine", reason: "expired", expiresAt: Date.parse(EXPIRES) };
    show();
    expect(
      screen.getByText(/^Your support access to Salon Yasmine ended at \d.*\. Open it again to go on\.$/),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(mocks.dismissSupportEnded).toHaveBeenCalledOnce();
  });

  it("says when support access ended early because the business could no longer be shown", () => {
    mocks.supportEnded = { name: "Salon Yasmine", reason: "lost", expiresAt: Date.parse(EXPIRES) };
    show();
    expect(
      screen.getByText(
        "Your support access to Salon Yasmine ended early: this business can no longer be shown to you.",
      ),
    ).toBeInTheDocument();
  });

  it("says the business was deleted when the super admin deleted it (ADR-0023)", () => {
    mocks.supportEnded = { name: "Salon Yasmine", reason: "deleted", expiresAt: Date.parse(EXPIRES) };
    show();
    expect(screen.getByText("Salon Yasmine was deleted.")).toBeInTheDocument();
  });
});
