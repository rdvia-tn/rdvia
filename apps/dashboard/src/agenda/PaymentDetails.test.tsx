import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Appointment } from "./AgendaPage";
import { PaymentDetails } from "./PaymentDetails";

const live = vi.hoisted((): { client: unknown } => ({ client: undefined }));
vi.mock("../business/BusinessProvider", () => ({
  useLoadedBusiness: () => ({ businessId: "b1", business: { timezone: "Africa/Tunis" }, role: "owner" }),
}));
vi.mock("../lib/firebase", () => ({ services: () => ({ db: {} }) }));
vi.mock("firebase/firestore", () => ({
  doc: (_parent: unknown, ...path: string[]) => ({ path: path.join("/") }),
  collection: () => ({}),
  query: () => ({}),
  where: () => ({}),
}));
vi.mock("../lib/live", () => ({
  useLiveDoc: () => ({ data: live.client }),
  useLiveQuery: () => ({ data: [] }),
}));

const appointment = { id: "a1", clientId: "c1" } as unknown as Appointment;

describe("PaymentDetails", () => {
  beforeEach(() => {
    live.client = undefined;
  });

  it("shows nothing for a client without history or deposit", () => {
    const { container } = render(<PaymentDetails appointment={appointment} locale="en" />);
    expect(container).toBeEmptyDOMElement();
  });

  it("shows the client's visits and no-shows", () => {
    live.client = { stats: { completed: 4, noShows: 1 } };
    render(<PaymentDetails appointment={appointment} locale="en" />);
    expect(screen.getByText("Visits: 4 · No-shows: 1")).toBeInTheDocument();
  });

  it("counts 0 for a counter the server has not created yet", () => {
    live.client = { stats: { completed: 1 } };
    render(<PaymentDetails appointment={appointment} locale="en" />);
    expect(screen.getByText("Visits: 1 · No-shows: 0")).toBeInTheDocument();
  });
});
