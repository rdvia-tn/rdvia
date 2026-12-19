import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, describe, expect, it, vi } from "vitest";
import { todayIn } from "../lib/time";
import { setLanguage } from "../i18n";
import type { StatsFetcher } from "./data";
import type { BusinessStats } from "./logic";
import { presetRange } from "./logic";
import { StatsScreen } from "./StatsPage";

const stats: BusinessStats = {
  from: "2026-11-16",
  to: "2026-12-15",
  appointments: {
    total: 120,
    byStatus: { pending_deposit: 6, confirmed: 30, cancelled: 12, completed: 60, no_show: 12 },
    byChannel: { dashboard: 36, whatsapp: 60, voice: 24 },
    bySource: { ai: 66, member: 42, client: 12 },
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
    expect(screen.getByText("No-shows: 12 out of 72 appointments with an outcome.")).toBeInTheDocument();
    // Intl puts a non-breaking space in "TND 380.000"; the test library normalises it, so match the amount itself.
    expect(screen.getByText(/380[.,]000/)).toBeInTheDocument();
    expect(screen.getByText("Deposits paid: 19 of 24.")).toBeInTheDocument();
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
    expect(await screen.findByText(/Sample figures/)).toBeInTheDocument();
    unmount();
    screenWith(vi.fn<StatsFetcher>().mockResolvedValue(stats), false);
    await screen.findByText("120");
    expect(screen.queryByText(/Sample figures/)).not.toBeInTheDocument();
  });

  it("shows an empty state when there is nothing in the period", async () => {
    screenWith(vi.fn<StatsFetcher>().mockResolvedValue(empty));
    expect(await screen.findByText("No appointments in this period")).toBeInTheDocument();
    expect(screen.getByText("Try a longer period.")).toBeInTheDocument();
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

  it("says the figures are loading until they arrive", async () => {
    let arrive: (v: BusinessStats) => void = () => undefined;
    screenWith(vi.fn<StatsFetcher>().mockReturnValue(new Promise((resolve) => (arrive = resolve))));
    expect(screen.getByText("Loading the figures…")).toBeInTheDocument();
    arrive(stats);
    expect(await screen.findByText("120")).toBeInTheDocument();
    expect(screen.queryByText("Loading the figures…")).not.toBeInTheDocument();
  });

  it("offers to try again after an error, and asks for the same period once more", async () => {
    const fetcher = vi.fn<StatsFetcher>().mockRejectedValueOnce(new Error("boom")).mockResolvedValue(stats);
    screenWith(fetcher);
    await screen.findByRole("alert");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("120")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[1]).toEqual(fetcher.mock.calls[0]);
  });

  it("ignores a slow answer for a period that is no longer the one on screen", async () => {
    const answers: ((v: BusinessStats) => void)[] = [];
    const fetcher = vi.fn<StatsFetcher>().mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    screenWith(fetcher);
    await userEvent.selectOptions(screen.getByLabelText("Period"), "last90");
    expect(fetcher).toHaveBeenCalledTimes(2);

    const [last30, last90] = answers;
    last90?.({ ...stats, appointments: { ...stats.appointments, total: 321 } });
    expect(await screen.findByText("321")).toBeInTheDocument();
    last30?.({ ...stats, appointments: { ...stats.appointments, total: 111 } }); // arrives late
    await Promise.resolve();
    expect(screen.queryByText("111")).not.toBeInTheDocument();
    expect(screen.getByText("321")).toBeInTheDocument();
  });

  it("does not keep showing the figures of the old period while the new one loads", async () => {
    const answers: ((v: BusinessStats) => void)[] = [];
    const fetcher = vi.fn<StatsFetcher>().mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    screenWith(fetcher);
    answers[0]?.(stats);
    expect(await screen.findByText("120")).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText("Period"), "last90");
    expect(screen.queryByText("120")).not.toBeInTheDocument();
    expect(screen.getByText("Loading the figures…")).toBeInTheDocument();
  });

  it("starts the custom dates from the period on screen", async () => {
    screenWith(vi.fn<StatsFetcher>().mockResolvedValue(stats));
    await screen.findByText("120");
    await userEvent.selectOptions(screen.getByLabelText("Period"), "last90");
    await userEvent.selectOptions(screen.getByLabelText("Period"), "custom");

    const { from, to } = presetRange("last90", todayIn("Africa/Tunis"));
    expect(screen.getByLabelText("From")).toHaveValue(from);
    expect(screen.getByLabelText("To")).toHaveValue(to);
  });

  it("marks both dates invalid while the period is impossible", async () => {
    screenWith(vi.fn<StatsFetcher>().mockResolvedValue(stats));
    await userEvent.selectOptions(screen.getByLabelText("Period"), "custom");
    expect(screen.getByLabelText("From")).not.toHaveAttribute("aria-invalid");
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-12-20" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-12-10" } });

    expect(screen.getByLabelText("From")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("To")).toHaveAttribute("aria-invalid", "true");
  });

  it("is available in Arabic, right to left", async () => {
    await setLanguage("ar");
    screenWith(vi.fn<StatsFetcher>().mockResolvedValue(stats));
    expect(await screen.findByRole("heading", { level: 1, name: "الإحصائيات" })).toBeInTheDocument();
    expect(document.documentElement).toHaveAttribute("dir", "rtl");
    expect(screen.getByText("الحجوزات حسب القناة")).toBeInTheDocument();
  });
});
