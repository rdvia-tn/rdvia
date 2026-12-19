import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BusinessPage } from "./pages";

const mocks = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock("../lib/firebase", () => ({ services: () => ({}) }));
vi.mock("../lib/api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  run: mocks.run,
}));
vi.mock("../business/BusinessProvider", () => ({
  useLoadedBusiness: () => ({
    businessId: "b1",
    business: { name: "Salon Yasmine", type: "salon", defaultLanguage: "fr", phone: null },
  }),
}));
vi.mock("./CallsForm", () => ({ CallsForm: () => null }));
vi.mock("./ExceptionsEditor", () => ({ ExceptionsEditor: () => null }));
vi.mock("./HoursForm", () => ({ HoursForm: () => null }));
vi.mock("./RemindersForm", () => ({ RemindersForm: () => null }));
vi.mock("./ServicesEditor", () => ({ ServicesEditor: () => null }));
vi.mock("./StaffEditor", () => ({ StaffEditor: () => null }));

beforeEach(() => {
  mocks.run.mockReset();
});

describe("BusinessPage", () => {
  it("saves the owner's changes through business.update", async () => {
    mocks.run.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<BusinessPage />);
    expect(screen.getByRole("heading", { name: "Business details" })).toBeInTheDocument();
    const name = screen.getByDisplayValue("Salon Yasmine");
    await user.clear(name);
    await user.type(name, "Salon Yasmine Lac");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(mocks.run).toHaveBeenCalledOnce();
    expect(mocks.run.mock.calls[0]?.[0]).toMatchObject({
      type: "business.update",
      businessId: "b1",
      profile: { name: "Salon Yasmine Lac", type: "salon", defaultLanguage: "fr" },
    });
    expect(await screen.findByText("Saved")).toBeInTheDocument();
    await user.type(name, "!");
    expect(screen.queryByText("Saved")).not.toBeInTheDocument();
  });

  it("shows the error and keeps the form when the save fails", async () => {
    mocks.run.mockRejectedValue(new Error("boom"));
    const user = userEvent.setup();
    render(<BusinessPage />);
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.queryByText("Saved")).not.toBeInTheDocument();
    expect(screen.getByDisplayValue("Salon Yasmine")).toBeInTheDocument();
  });
});
