import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as Api from "../lib/api";
import type { Appointment } from "./AgendaPage";
import { AppointmentDialog } from "./AppointmentDialog";

const mocks = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock("../business/BusinessProvider", () => ({
  localized: (name: Record<string, string>, lang: string) => name[lang] ?? name.en ?? "",
  useLoadedBusiness: () => ({
    businessId: "b1",
    business: { timezone: "Africa/Tunis" },
    services: [{ id: "s1", name: { en: "Haircut" } }],
    staff: [{ id: "st1", name: "Yasmine" }],
  }),
}));
vi.mock("../lib/api", async (original) => ({ ...(await original<typeof Api>()), run: mocks.run }));
// The deposit and attendance block reads Firestore: not the subject here.
vi.mock("./PaymentDetails", () => ({ PaymentDetails: () => null }));

const at = (iso: string) => ({ toMillis: () => Date.parse(iso) });
const appointment = (status: string) =>
  ({
    id: "a1",
    status,
    clientId: "c1",
    clientName: "Amina",
    serviceId: "s1",
    staffId: "st1",
    reasonCategory: "haircut",
    channel: "dashboard",
    startAt: at("2026-12-17T15:00:00Z"),
    endAt: at("2026-12-17T15:45:00Z"),
  }) as unknown as Appointment;

describe("AppointmentDialog", () => {
  const onClose = vi.fn();
  beforeEach(() => {
    onClose.mockReset();
    mocks.run.mockReset().mockResolvedValue({});
  });

  it("shows who, when and the status", () => {
    render(<AppointmentDialog appointment={appointment("confirmed")} onClose={onClose} />);
    expect(screen.getByRole("dialog", { name: "Appointment" })).toBeInTheDocument();
    expect(screen.getByText("Amina")).toBeInTheDocument();
    expect(screen.getByText("Confirmed")).toBeInTheDocument();
    expect(screen.getByText(/16:00–16:45/)).toBeInTheDocument(); // Tunis time
    expect(screen.getByText("Yasmine")).toBeInTheDocument();
  });

  it("asks before cancelling, and keeps the appointment when the answer is no", async () => {
    render(<AppointmentDialog appointment={appointment("confirmed")} onClose={onClose} />);
    await userEvent.click(screen.getByRole("button", { name: "Cancel appointment" }));
    expect(screen.getByText("Cancel this appointment? The time slot becomes free again.")).toBeInTheDocument();
    expect(mocks.run).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Keep the appointment" }));
    expect(screen.getByRole("button", { name: "Cancel appointment" })).toBeInTheDocument();
    expect(mocks.run).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("cancels once confirmed, then closes", async () => {
    render(<AppointmentDialog appointment={appointment("confirmed")} onClose={onClose} />);
    await userEvent.click(screen.getByRole("button", { name: "Cancel appointment" }));
    await userEvent.click(screen.getByRole("button", { name: "Yes, cancel it" }));
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledOnce();
    });
    expect(mocks.run).toHaveBeenCalledWith({
      type: "appointment.setStatus",
      businessId: "b1",
      appointmentId: "a1",
      status: "cancelled",
    });
  });

  it("does not ask for the other changes", async () => {
    render(<AppointmentDialog appointment={appointment("confirmed")} onClose={onClose} />);
    await userEvent.click(screen.getByRole("button", { name: "Mark as done" }));
    await waitFor(() => {
      expect(mocks.run).toHaveBeenCalledWith(expect.objectContaining({ status: "completed" }));
    });
  });

  it("offers nothing for an appointment that is over", () => {
    render(<AppointmentDialog appointment={appointment("cancelled")} onClose={onClose} />);
    expect(screen.queryByRole("button", { name: "Cancel appointment" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark as done" })).not.toBeInTheDocument();
  });
});
