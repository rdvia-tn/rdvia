import type { OperatorBusinessView } from "@rdvia/shared";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Businesses } from "./Businesses";

// Operators see every business and open one (ADR-0022).
const SALON: OperatorBusinessView = {
  businessId: "b1",
  name: "Salon Yasmine",
  type: "salon",
  onboarded: true,
  createdAt: "2026-12-01T09:00:00.000Z",
  owner: { uid: "u1", email: "yasmine@example.test" },
  members: 3,
  subscription: { plan: "pro", status: "past_due", coveredUntil: "2026-12-15T09:00:00.000Z" },
};
const GARAGE: OperatorBusinessView = {
  ...SALON,
  businessId: "b2",
  name: "Garage Central",
  type: "garage",
  onboarded: false,
  owner: { uid: "u2", email: null },
  members: 1,
  subscription: null,
};

function show(over: Partial<Parameters<typeof Businesses>[0]> = {}) {
  const handlers = { onRefresh: vi.fn(), onOpen: vi.fn(), onBilling: vi.fn() };
  render(
    <Businesses businesses={[SALON, GARAGE]} truncated={false} error={null} busy={false} {...handlers} {...over} />,
  );
  return handlers;
}
const row = (name: string) => {
  const item = screen.getByText(name).closest("li");
  if (!item) throw new Error(`no row for ${name}`);
  return within(item);
};

describe("Businesses", () => {
  it("lists each business with its owner, team size and billing status", () => {
    show();
    const salon = row("Salon Yasmine");
    expect(salon.getByText("Payment due")).toBeInTheDocument();
    expect(salon.getByText(/Owner: yasmine@example\.test/)).toBeInTheDocument();
    expect(salon.getByText(/Users: 3 · Created/)).toBeInTheDocument();

    const garage = row("Garage Central");
    expect(garage.getByText("No plan")).toBeInTheDocument();
    expect(garage.getByText("Setting up")).toBeInTheDocument();
    expect(garage.getByText(/Owner: No email/)).toBeInTheDocument();
  });

  it("hands the chosen business to Open and to Billing", async () => {
    const handlers = show();
    await userEvent.click(row("Garage Central").getByRole("button", { name: "Open" }));
    expect(handlers.onOpen).toHaveBeenCalledWith(GARAGE);
    await userEvent.click(row("Salon Yasmine").getByRole("button", { name: "Billing" }));
    expect(handlers.onBilling).toHaveBeenCalledWith(SALON);
    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(handlers.onRefresh).toHaveBeenCalledOnce();
  });

  it("waits, says when there is none, and says when the list is cut", () => {
    const { unmount } = render(
      <Businesses
        businesses={null}
        truncated={false}
        error={null}
        busy={false}
        onRefresh={vi.fn()}
        onOpen={vi.fn()}
        onBilling={vi.fn()}
      />,
    );
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
    unmount();

    show({ businesses: [] });
    expect(screen.getByText("No business yet")).toBeInTheDocument();

    show({ truncated: true });
    expect(screen.getByText("Only the 2 most recent businesses are shown.")).toBeInTheDocument();
  });

  it("shows why the list could not load", () => {
    show({ businesses: null, error: { key: "errors.permission", ref: "ref-1" } });
    expect(screen.getByRole("alert")).toHaveTextContent("ref-1");
  });
});
