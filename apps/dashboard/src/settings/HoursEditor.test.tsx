import type { WeeklyHours } from "@rdvia/shared";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { HoursEditor, invalidDays, nextInterval } from "./HoursEditor";

function Harness({ initial, onValue }: { initial: WeeklyHours; onValue: (v: WeeklyHours) => void }) {
  const [value, setValue] = useState(initial);
  return (
    <HoursEditor
      idPrefix="t"
      value={value}
      onChange={(next) => {
        setValue(next);
        onValue(next);
      }}
    />
  );
}

const monday: WeeklyHours = { "1": [{ start: "09:00", end: "13:00" }] };

describe("HoursEditor", () => {
  it("opens a closed day with default hours and closes it again", async () => {
    let latest: WeeklyHours = monday;
    render(<Harness initial={monday} onValue={(v) => (latest = v)} />);
    const tuesday = screen.getByRole("group", { name: "Tuesday" });
    await userEvent.click(within(tuesday).getByRole("checkbox"));
    expect(latest["2"]).toEqual([{ start: "09:00", end: "17:00" }]);
    await userEvent.click(within(tuesday).getByRole("checkbox"));
    expect(latest).toEqual(monday);
    expect("2" in latest).toBe(false);
  });

  it("adds a period after the last one and removes it", async () => {
    let latest: WeeklyHours = monday;
    render(<Harness initial={monday} onValue={(v) => (latest = v)} />);
    const day = screen.getByRole("group", { name: "Monday" });
    await userEvent.click(within(day).getByRole("button", { name: /Add hours/ }));
    expect(latest["1"]).toEqual([
      { start: "09:00", end: "13:00" },
      { start: "14:00", end: "18:00" },
    ]);
    const [, second] = within(day).getAllByRole("button", { name: "Remove these hours" });
    if (!second) throw new Error("second period missing");
    await userEvent.click(second);
    expect(latest).toEqual(monday);
  });

  it("flags overlapping periods on their day only", () => {
    const overlap: WeeklyHours = {
      "1": [
        { start: "09:00", end: "13:00" },
        { start: "12:00", end: "15:00" },
      ],
      "2": [{ start: "09:00", end: "12:00" }],
    };
    render(<Harness initial={overlap} onValue={() => undefined} />);
    expect(within(screen.getByRole("group", { name: "Monday" })).getByRole("alert")).toHaveTextContent(/overlap/);
    expect(within(screen.getByRole("group", { name: "Tuesday" })).queryByRole("alert")).toBeNull();
  });
});

describe("helpers", () => {
  it("reports invalid days from the shared schema", () => {
    expect(invalidDays(monday).size).toBe(0);
    expect([...invalidDays({ "3": [{ start: "10:00", end: "09:00" }] })]).toEqual(["3"]);
    expect([...invalidDays({ "4": [{ start: "10:02", end: "11:00" }] })]).toEqual(["4"]);
  });

  it("proposes the next period without passing midnight", () => {
    expect(nextInterval([])).toEqual({ start: "09:00", end: "17:00" });
    expect(nextInterval([{ start: "20:00", end: "23:00" }])).toEqual({ start: "22:00", end: "23:55" });
  });
});
