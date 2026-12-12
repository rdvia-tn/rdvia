import { describe, expect, it } from "vitest";
import {
  DEFAULT_REMINDER_OFFSETS,
  REMINDER_DISPATCH_LOOKAHEAD_MS,
  REMINDER_LATE_GRACE_MS,
  dispatchDecision,
  reminderTimeliness,
  REMINDER_ON_TIME_MS,
  planReminders,
  reminderId,
} from "./reminders.js";

const H = 3_600_000;
const start = Date.UTC(2026, 11, 10, 9, 0);

describe("planReminders", () => {
  it("plans the default day-before and two-hours-before reminders, sorted by due time", () => {
    expect(planReminders(start, DEFAULT_REMINDER_OFFSETS, start - 3 * 24 * H)).toEqual([
      { offsetMin: 1440, dueAt: start - 24 * H },
      { offsetMin: 120, dueAt: start - 2 * H },
    ]);
  });

  it("drops reminders that would be due too soon or in the past", () => {
    // Booked 3 hours before: only the 2-hour reminder is still ahead.
    expect(planReminders(start, [1440, 120], start - 3 * H).map((r) => r.offsetMin)).toEqual([120]);
    // Booked 2h10 before: the 2-hour reminder would be due in 10 minutes, under the 15-minute lead.
    expect(planReminders(start, [120], start - 2 * H - 10 * 60_000)).toEqual([]);
    expect(planReminders(start, [120], start - 2 * H - 15 * 60_000)).toHaveLength(1);
  });

  it("ignores duplicate offsets and handles none", () => {
    expect(planReminders(start, [120, 120], start - 24 * H)).toHaveLength(1);
    expect(planReminders(start, [], start - 24 * H)).toEqual([]);
  });
});

describe("dispatchDecision", () => {
  const now = start - 3 * H;
  it("queues reminders due within the lookahead, waits for later ones", () => {
    expect(dispatchDecision(now + REMINDER_DISPATCH_LOOKAHEAD_MS, now)).toBe("queue");
    expect(dispatchDecision(now - 60_000, now)).toBe("queue");
    expect(dispatchDecision(now + REMINDER_DISPATCH_LOOKAHEAD_MS + 1, now)).toBe("wait");
  });
  it("skips reminders that are too late", () => {
    expect(dispatchDecision(now - REMINDER_LATE_GRACE_MS, now)).toBe("queue");
    expect(dispatchDecision(now - REMINDER_LATE_GRACE_MS - 1, now)).toBe("late");
  });
});

it("reminderId is stable per appointment and offset", () => {
  expect(reminderId("appt1", 120)).toBe("appt1_120");
});

describe("reminderTimeliness", () => {
  const due = 1_000_000_000;
  it("is on time up to the grace after the due time, late after", () => {
    expect(reminderTimeliness(due, due - 1000)).toBe("on_time");
    expect(reminderTimeliness(due, due + REMINDER_ON_TIME_MS)).toBe("on_time");
    expect(reminderTimeliness(due, due + REMINDER_ON_TIME_MS + 1)).toBe("late");
  });
});
