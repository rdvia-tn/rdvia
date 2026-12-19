import type { OperatorBusinessView } from "@rdvia/shared";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Businesses } from "./Businesses";

const { run } = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock("../lib/firebase", () => ({ services: () => ({}) }));
vi.mock("../lib/api", async (importOriginal) => ({ ...(await importOriginal<object>()), run }));

// Operators see every business and open one (ADR-0022).
const SALON: OperatorBusinessView = {
  businessId: "b1",
  name: "Salon Yasmine",
  type: "salon",
  defaultLanguage: "fr",
  phone: "+21620123456",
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
  const handlers = { onRefresh: vi.fn(), onOpen: vi.fn(), onBilling: vi.fn(), onChanged: vi.fn() };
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
        onChanged={vi.fn()}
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

  it("edits a business's details without opening it, and closes back on the Edit button", async () => {
    run.mockReset().mockResolvedValue({ ok: true });
    const handlers = show();
    const salon = row("Salon Yasmine");
    const edit = salon.getByRole("button", { name: "Edit" });
    await userEvent.click(edit);
    expect(edit).toHaveAttribute("aria-expanded", "true");
    const name = salon.getByLabelText("Business name");
    expect(name).toHaveValue("Salon Yasmine");
    expect(salon.getByLabelText(/Business phone/)).toHaveValue("+21620123456");

    await userEvent.clear(name);
    await userEvent.type(name, "Salon Yasmine Lac 2");
    await userEvent.selectOptions(salon.getByLabelText("Main language with clients"), "ar");
    await userEvent.click(salon.getByRole("button", { name: "Save" }));

    expect(run).toHaveBeenCalledWith({
      type: "operator.updateBusiness",
      businessId: "b1",
      profile: { name: "Salon Yasmine Lac 2", type: "salon", defaultLanguage: "ar", phone: "+21620123456" },
    });
    expect(handlers.onChanged).toHaveBeenCalledWith({ ...SALON, name: "Salon Yasmine Lac 2", defaultLanguage: "ar" });
    expect(await salon.findByText("Saved")).toBeInTheDocument();

    await userEvent.click(salon.getByRole("button", { name: "Close" }));
    expect(screen.queryByLabelText("Business name")).not.toBeInTheDocument();
    expect(edit).toHaveFocus();
  });

  it("checks the fields before sending and shows what the server refused", async () => {
    run.mockReset().mockRejectedValue(new Error("down"));
    show();
    const garage = row("Garage Central");
    await userEvent.click(garage.getByRole("button", { name: "Edit" }));
    await userEvent.clear(garage.getByLabelText("Business name"));
    await userEvent.click(garage.getByRole("button", { name: "Save" }));
    expect(run).not.toHaveBeenCalled();
    expect(garage.getByLabelText("Business name")).toHaveAttribute("aria-invalid", "true");

    await userEvent.type(garage.getByLabelText("Business name"), "Garage Central");
    await userEvent.click(garage.getByRole("button", { name: "Save" }));
    expect(await garage.findByRole("alert")).toBeInTheDocument();
    expect(garage.queryByText("Saved")).not.toBeInTheDocument();
  });
});
