import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, describe, expect, it, vi } from "vitest";
import { setLanguage } from "../i18n";
import type { StatsFetcher } from "./data";
import type { BusinessStats } from "./logic";
import { StatsScreen } from "./StatsPage";

const stats: BusinessStats = {
  from: "2026-11-16",
  to: "2026-12-15",
  appointments: {
    total: 120,
    byStatus: { pending_deposit: 6, confirmed: 30, cancelled: 12, completed: 60, no_show: 12 },
    byChannel: { dashboard: 36, whatsapp: 60, voice: 24 },
    bySource: { ai: 66, staff: 42, client: 12 },
  },
  attendance: { completed: 60, noShows: 12, noShowRate: 12 / 72 },
  deposits: { requested: 24, paid: 19, collectedMillimes: 380_000 },
};
const empty: BusinessStats = {
  ...stats,
  appointments: { ...stats.appointments, total: 0 },
  deposits: { requested: 0, paid: 0, collectedMillimes: 0 },
};

const screenWith = (fetcher: StatsFetcher, sample = false) =>
  render(<StatsScreen businessId="b1" timezone="Africa/Tunis" fetcher={fetcher} sample={sample} />);

describe("StatsScreen", () => {
  afterAll(async () => {
    await setLanguage("en");
  });

  it("shows the numbers of the period, with the breakdowns", async () => {
    const fetcher = vi.fn<StatsFetcher>().mockResolvedValue(stats);
    screenWith(fetcher);
    expect(await screen.findByText("120")).toBeInTheDocument();
    expect(screen.getByText("16.7%")).toBeInTheDocument();
    expect(screen.getByText("12 no-shows out of 72 appointments with an outcome.")).toBeInTheDocument();
    // Intl puts a non-breaking space in "TND 380.000"; the test library normalises it, so match the amount itself.
    expect(screen.getByText(/380[.,]000/)).toBeInTheDocument();
    expect(screen.getByText("19 of 24 deposits paid.")).toBeInTheDocument();
    for (const label of ["WhatsApp", "Phone", "The assistant", "The team", "The client", "Confirmed", "No-show"]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
    expect(fetcher).toHaveBeenCalledWith("b1", expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), expect.any(String));
  });

  it("writes a dash and says why when no appointment has an outcome yet", async () => {
    const noOutcome = { ...stats, attendance: { completed: 0, noShows: 0, noShowRate: null } };
    screenWith(vi.fn<StatsFetcher>().mockResolvedValue(noOutcome));
    expect(await screen.findByText("–")).toBeInTheDocument();
    expect(screen.getByText("No completed or missed appointments in this period yet.")).toBeInTheDocument();
  });

  it("shows a banner only while the data is sample data", async () => {
    const { unmount } = screenWith(vi.fn<StatsFetcher>().mockResolvedValue(stats), true);
    expect(await screen.findByRole("note")).toHaveTextContent("Sample figures");
    unmount();
    screenWith(vi.fn<StatsFetcher>().mockResolvedValue(stats), false);
    await screen.findByText("120");
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
  });

  it("shows an empty state when there is nothing in the period", async () => {
    screenWith(vi.fn<StatsFetcher>().mockResolvedValue(empty));
    expect(await screen.findByText("No appointments in this period. Try a longer period.")).toBeInTheDocument();
    expect(screen.queryByText("Bookings")).not.toBeInTheDocument();
  });

  it("shows the error when the numbers cannot be loaded", async () => {
    screenWith(vi.fn<StatsFetcher>().mockRejectedValue(new Error("boom")));
    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong. Please try again.");
  });

  it("refuses an impossible custom period and never asks for it", async () => {
    const fetcher = vi.fn<StatsFetcher>().mockResolvedValue(stats);
    screenWith(fetcher);
    await screen.findByText("120");
    await userEvent.selectOptions(screen.getByLabelText("Period"), "custom");
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-12-20" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-12-10" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("The start date must not be after the end date.");
    expect(screen.queryByText("120")).not.toBeInTheDocument();
    for (const [, from, to] of fetcher.mock.calls) expect(from <= to).toBe(true);
  });

  it("is available in Arabic, right to left", async () => {
    await setLanguage("ar");
    screenWith(vi.fn<StatsFetcher>().mockResolvedValue(stats));
    expect(await screen.findByRole("heading", { level: 1, name: "الإحصائيات" })).toBeInTheDocument();
    expect(document.documentElement).toHaveAttribute("dir", "rtl");
    expect(screen.getByText("الحجوزات حسب القناة")).toBeInTheDocument();
  });
});
