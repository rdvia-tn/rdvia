import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HomePage } from "./HomePage";

const ts = (ms: number) => ({ toMillis: () => ms });
const NOW = Date.now();
const H = 3_600_000;

const mocks = vi.hoisted(() => ({
  today: { data: [] as unknown[] | undefined, error: null as Error | null },
  failed: false,
}));
vi.mock("../lib/live", () => ({ useLiveQuery: () => mocks.today }));
vi.mock("../lib/firebase", () => ({ services: () => ({ db: {} }) }));
vi.mock("firebase/firestore", () => ({
  collection: () => ({}),
  query: () => ({}),
  where: () => ({}),
  orderBy: () => ({}),
  Timestamp: { fromMillis: (ms: number) => ({ ms }) },
}));
vi.mock("../business/BusinessProvider", () => ({
  useLoadedBusiness: () => ({
    businessId: "b1",
    business: { name: "Salon Yasmine", timezone: "Africa/Tunis" },
    services: [{ id: "s1", name: { en: "Haircut", fr: "Coupe", ar: "قص" } }],
    staff: [{ id: "st1", name: "Amira" }],
  }),
  localized: (name: Record<string, string>) => name.en ?? "",
}));
vi.mock("./notifications", () => ({
  useNotifications: () => ({
    attention: [],
    bookings: [],
    failed: mocks.failed,
  }),
}));
vi.mock("../agenda/NewAppointmentDialog", () => ({ NewAppointmentDialog: () => null }));

const appt = (id: string, clientName: string, start: number, status = "confirmed") => ({
  id,
  clientName,
  serviceId: "s1",
  staffId: "st1",
  status,
  startAt: ts(start),
  endAt: ts(start + H / 2),
});

function show() {
  render(
    <MemoryRouter>
      <HomePage />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  mocks.failed = false;
  mocks.today = {
    data: [appt("a1", "Lina", NOW + H), appt("a2", "Sami", NOW + 2 * H), appt("a3", "Ines", NOW + 3 * H, "cancelled")],
    error: null,
  };
});

describe("HomePage", () => {
  it("counts today's appointments and lists them, without the cancelled one", () => {
    show();
    const tile = screen.getByRole("link", { name: /Appointments today/ });
    expect(within(tile).getByText("2", { selector: ".sr-only" })).toBeInTheDocument();
    const schedule = screen.getByRole("heading", { name: "Today's schedule" }).closest("section");
    if (!schedule) throw new Error("schedule section missing");
    expect(within(schedule).getByText("Lina")).toBeInTheDocument();
    expect(within(schedule).getByText("Sami")).toBeInTheDocument();
    expect(within(schedule).queryByText("Ines")).toBeNull();
  });

  it("names the next appointment", () => {
    show();
    const tile = screen.getByRole("link", { name: /Next appointment/ });
    expect(tile).toHaveTextContent("Lina");
    expect(tile).toHaveTextContent("Haircut");
  });

  it("shows an error, not an empty day, when the agenda cannot be read", () => {
    mocks.today = { data: [], error: new Error("permission-denied") };
    show();
    expect(screen.getAllByRole("alert")[0]).toHaveTextContent("Something went wrong");
    expect(screen.queryByText("No appointments today")).toBeNull();
  });

  it("shows an error, not 'no one is waiting', when conversations cannot be read", () => {
    mocks.failed = true;
    show();
    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong");
    expect(screen.queryByText("No one is waiting")).toBeNull();
  });
});
