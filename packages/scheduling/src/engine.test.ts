import { DateTime } from "luxon";
import { describe, expect, it } from "vitest";
import {
  businessIntervals,
  checkBooking,
  dayRange,
  exceptionFor,
  getAvailableSlots,
  intersect,
  localDate,
  lockIds,
  staffIntervals,
  type BookingPolicy,
  type ScheduleContext,
  type ServiceSpec,
} from "./engine.js";

const TZ = "Africa/Tunis"; // UTC+1, no DST
const at = (iso: string, zone = TZ): number => DateTime.fromISO(iso, { zone }).toMillis();
const hhmm = (ms: number, zone = TZ): string => DateTime.fromMillis(ms, { zone }).toFormat("HH:mm");

// 2026-12-07 is a Monday.
const MON = "2026-12-07";
const SAT = "2026-12-12";
const SUN = "2026-12-13";

const service: ServiceSpec = { id: "cleaning", durationMin: 30, bufferMin: 10, active: true };

const baseCtx = (over: Partial<ScheduleContext> = {}): ScheduleContext => ({
  timezone: TZ,
  openingHours: {
    "1": [
      { start: "09:00", end: "13:00" },
      { start: "15:00", end: "19:00" },
    ],
    "2": [{ start: "09:00", end: "19:00" }],
    "6": [{ start: "09:00", end: "12:00" }],
  },
  exceptions: [],
  staff: [
    { id: "amel", serviceIds: ["cleaning", "checkup"], hours: null, active: true },
    {
      id: "karim",
      serviceIds: ["cleaning"],
      hours: { "1": [{ start: "10:00", end: "12:00" }] },
      active: true,
    },
  ],
  busy: [],
  ...over,
});

const policy = (over: Partial<BookingPolicy> = {}): BookingPolicy => ({
  slotStepMin: 30,
  minNoticeMin: 60,
  maxDaysAhead: 30,
  now: at("2026-12-06T08:00"),
  applyClientLimits: true,
  ...over,
});

describe("intersect", () => {
  it("returns overlapping parts of two sorted lists", () => {
    const r = intersect(
      [
        { start: 0, end: 10 },
        { start: 20, end: 30 },
      ],
      [{ start: 5, end: 25 }],
    );
    expect(r).toEqual([
      { start: 5, end: 10 },
      { start: 20, end: 25 },
    ]);
  });
  it("drops touching intervals", () => {
    expect(intersect([{ start: 0, end: 10 }], [{ start: 10, end: 20 }])).toEqual([]);
  });
});

describe("businessIntervals", () => {
  it("uses weekly hours in the business timezone", () => {
    const r = businessIntervals(baseCtx(), MON);
    expect(r.map((i) => [hhmm(i.start), hhmm(i.end)])).toEqual([
      ["09:00", "13:00"],
      ["15:00", "19:00"],
    ]);
    // 09:00 Tunis = 08:00 UTC
    expect(new Date(r[0]?.start ?? 0).toISOString()).toBe("2026-12-07T08:00:00.000Z");
  });
  it("is closed on days without hours", () => {
    expect(businessIntervals(baseCtx(), SUN)).toEqual([]);
  });
  it("supports 24:00 as an end", () => {
    const ctx = baseCtx({ openingHours: { "1": [{ start: "20:00", end: "24:00" }] } });
    const [i] = businessIntervals(ctx, MON);
    expect(i && (i.end - i.start) / 3_600_000).toBe(4);
    expect(i && localDate(i.end, TZ)).toBe("2026-12-08");
  });
});

describe("exceptions", () => {
  const ramadan = {
    from: "2026-12-01",
    to: "2026-12-31",
    closed: false,
    intervals: [{ start: "10:00", end: "15:00" }],
  };
  const holiday = { from: MON, to: MON, closed: true, intervals: [] };
  const oneDay = { from: "2026-12-08", to: "2026-12-08", closed: false, intervals: [{ start: "11:00", end: "12:00" }] };

  it("special hours replace weekly hours, including on normally closed days", () => {
    const ctx = baseCtx({ exceptions: [ramadan] });
    expect(businessIntervals(ctx, MON).map((i) => [hhmm(i.start), hhmm(i.end)])).toEqual([["10:00", "15:00"]]);
    expect(businessIntervals(ctx, SUN).map((i) => [hhmm(i.start), hhmm(i.end)])).toEqual([["10:00", "15:00"]]);
  });
  it("a closure wins over special hours", () => {
    expect(exceptionFor(MON, [ramadan, holiday])).toBe(holiday);
    expect(businessIntervals(baseCtx({ exceptions: [ramadan, holiday] }), MON)).toEqual([]);
  });
  it("the most specific (latest starting) special hours win", () => {
    expect(exceptionFor("2026-12-08", [ramadan, oneDay])).toBe(oneDay);
  });
  it("ranges are inclusive", () => {
    expect(exceptionFor("2026-12-31", [ramadan])).toBe(ramadan);
    expect(exceptionFor("2027-01-01", [ramadan])).toBeUndefined();
  });
  it("staff own hours are capped by exception hours", () => {
    const ctx = baseCtx({ exceptions: [ramadan] });
    const karim = ctx.staff[1];
    expect(karim && staffIntervals(ctx, karim, MON).map((i) => [hhmm(i.start), hhmm(i.end)])).toEqual([
      ["10:00", "12:00"],
    ]);
  });
});

describe("staffIntervals", () => {
  it("inherits business hours when hours is null", () => {
    const ctx = baseCtx();
    const amel = ctx.staff[0];
    expect(amel && staffIntervals(ctx, amel, MON)).toHaveLength(2);
  });
  it("intersects own hours with business hours", () => {
    const ctx = baseCtx({
      staff: [{ id: "x", serviceIds: [], hours: { "1": [{ start: "08:00", end: "16:00" }] }, active: true }],
    });
    const x = ctx.staff[0];
    expect(x && staffIntervals(ctx, x, MON).map((i) => [hhmm(i.start), hhmm(i.end)])).toEqual([
      ["09:00", "13:00"],
      ["15:00", "16:00"],
    ]);
  });
});

describe("getAvailableSlots", () => {
  it("lists slots per eligible staff on the step grid, sorted", () => {
    const slots = getAvailableSlots(baseCtx(), service, policy(), MON);
    const amel = slots.filter((s) => s.staffId === "amel").map((s) => hhmm(s.start));
    const karim = slots.filter((s) => s.staffId === "karim").map((s) => hhmm(s.start));
    expect(amel).toEqual([
      "09:00",
      "09:30",
      "10:00",
      "10:30",
      "11:00",
      "11:30",
      "12:00",
      "12:30",
      "15:00",
      "15:30",
      "16:00",
      "16:30",
      "17:00",
      "17:30",
      "18:00",
      "18:30",
    ]);
    expect(karim).toEqual(["10:00", "10:30", "11:00", "11:30"]);
    expect(slots.map((s) => s.start)).toEqual([...slots.map((s) => s.start)].sort((a, b) => a - b));
  });
  it("lets the service end exactly at closing; the buffer may run past it", () => {
    const slots = getAvailableSlots(baseCtx(), service, policy(), SAT);
    expect(
      slots
        .filter((s) => s.staffId === "amel")
        .map((s) => hhmm(s.start))
        .at(-1),
    ).toBe("11:30");
  });
  it("filters by staff", () => {
    const slots = getAvailableSlots(baseCtx(), service, policy(), MON, "karim");
    expect(new Set(slots.map((s) => s.staffId))).toEqual(new Set(["karim"]));
  });
  it("skips staff who cannot perform the service or are inactive", () => {
    const checkup = { ...service, id: "checkup" };
    expect(new Set(getAvailableSlots(baseCtx(), checkup, policy(), MON).map((s) => s.staffId))).toEqual(
      new Set(["amel"]),
    );
    const ctx = baseCtx();
    const inactive = { ...ctx, staff: ctx.staff.map((s) => ({ ...s, active: false })) };
    expect(getAvailableSlots(inactive, service, policy(), MON)).toEqual([]);
  });
  it("returns nothing for an inactive service or a closed day", () => {
    expect(getAvailableSlots(baseCtx(), { ...service, active: false }, policy(), MON)).toEqual([]);
    expect(getAvailableSlots(baseCtx(), service, policy(), SUN)).toEqual([]);
  });
  it("removes slots whose service + buffer overlap an existing booking", () => {
    // Existing booking 10:00–10:40 (30 min + 10 min buffer) for amel.
    const busy = [{ staffId: "amel", start: at(`${MON}T10:00`), end: at(`${MON}T10:40`) }];
    const slots = getAvailableSlots(baseCtx({ busy }), service, policy(), MON, "amel").map((s) => hhmm(s.start));
    // 09:30 blocked: 09:30–10:10 overlaps. 10:00, 10:30 overlap. 11:00 free.
    expect(slots.slice(0, 3)).toEqual(["09:00", "11:00", "11:30"]);
  });
  it("applies minimum notice relative to now", () => {
    const p = policy({ now: at(`${MON}T09:10`), minNoticeMin: 60 });
    const first = getAvailableSlots(baseCtx(), service, p, MON, "amel")[0];
    expect(first && hhmm(first.start)).toBe("10:30");
  });
  it("never offers past slots, even without client limits", () => {
    const p = policy({ now: at(`${MON}T12:10`), applyClientLimits: false });
    const first = getAvailableSlots(baseCtx(), service, p, MON, "amel")[0];
    expect(first && hhmm(first.start)).toBe("12:30");
  });
  it("respects the booking horizon in local days", () => {
    const p = policy({ now: at("2026-12-06T23:30"), maxDaysAhead: 1 });
    expect(getAvailableSlots(baseCtx(), service, p, MON).length).toBeGreaterThan(0); // tomorrow
    expect(getAvailableSlots(baseCtx(), service, p, "2026-12-08")).toEqual([]); // day after
    expect(
      getAvailableSlots(baseCtx(), service, { ...p, applyClientLimits: false }, "2026-12-08").length,
    ).toBeGreaterThan(0);
  });
  it("uses a 15-minute grid when configured", () => {
    const slots = getAvailableSlots(baseCtx(), service, policy({ slotStepMin: 15 }), SAT, "amel");
    expect(slots.map((s) => hhmm(s.start)).slice(0, 3)).toEqual(["09:00", "09:15", "09:30"]);
    expect(slots.at(-1) && hhmm(slots.at(-1)?.start ?? 0)).toBe("11:30");
  });
});

describe("checkBooking", () => {
  const ok = (start: number, ctx = baseCtx(), p = policy()) =>
    checkBooking(ctx, service, p, { staffId: "amel", start });

  it("accepts a valid booking and returns end and blockedUntil", () => {
    const r = ok(at(`${MON}T09:00`));
    expect(r).toEqual({
      ok: true,
      start: at(`${MON}T09:00`),
      end: at(`${MON}T09:30`),
      blockedUntil: at(`${MON}T09:40`),
    });
  });
  it("accepts off-grid but aligned times (staff can book 09:05)", () => {
    expect(ok(at(`${MON}T09:05`)).ok).toBe(true);
  });
  it.each([
    ["misaligned", at(`${MON}T09:02`)],
    ["closed", at(`${SUN}T10:00`)],
    ["outside_hours", at(`${MON}T12:45`)], // 12:45 + 30 > 13:00
    ["outside_hours", at(`${MON}T13:30`)], // lunch break
    ["too_soon", at("2026-12-06T08:30")],
    ["too_far", at("2027-02-01T10:00")],
  ])("rejects %s", (reason, start) => {
    expect(ok(start)).toEqual({ ok: false, reason });
  });
  it("rejects overlaps with existing bookings, including their buffer", () => {
    const busy = [{ staffId: "amel", start: at(`${MON}T10:00`), end: at(`${MON}T10:40`) }];
    expect(ok(at(`${MON}T10:35`), baseCtx({ busy }))).toEqual({ ok: false, reason: "slot_unavailable" });
    expect(ok(at(`${MON}T09:25`), baseCtx({ busy }))).toEqual({ ok: false, reason: "slot_unavailable" }); // own buffer
    expect(ok(at(`${MON}T10:40`), baseCtx({ busy })).ok).toBe(true);
    expect(ok(at(`${MON}T09:20`), baseCtx({ busy })).ok).toBe(true); // 09:20–10:00 ends exactly at the busy start
  });
  it("ignores other staff members' bookings", () => {
    const busy = [{ staffId: "karim", start: at(`${MON}T10:00`), end: at(`${MON}T10:40`) }];
    expect(ok(at(`${MON}T10:00`), baseCtx({ busy })).ok).toBe(true);
  });
  it("rejects inactive service or staff, and staff who cannot perform it", () => {
    const ctx = baseCtx();
    expect(
      checkBooking(ctx, { ...service, active: false }, policy(), { staffId: "amel", start: at(`${MON}T09:00`) }),
    ).toEqual({ ok: false, reason: "inactive" });
    expect(checkBooking(ctx, service, policy(), { staffId: "nobody", start: at(`${MON}T09:00`) })).toEqual({
      ok: false,
      reason: "inactive",
    });
    expect(
      checkBooking(ctx, { ...service, id: "checkup" }, policy(), { staffId: "karim", start: at(`${MON}T10:00`) }),
    ).toEqual({ ok: false, reason: "staff_cannot_perform" });
  });
  it("skips notice and horizon for staff bookings, but never allows the past", () => {
    const p = policy({ applyClientLimits: false });
    expect(ok(at("2027-02-01T10:00"), baseCtx(), p).ok).toBe(true);
    expect(ok(at("2026-12-07T09:00"), baseCtx(), { ...p, now: at("2026-12-07T08:55") }).ok).toBe(true);
    expect(ok(at("2026-12-07T09:00"), baseCtx(), { ...p, now: at("2026-12-07T09:01") })).toEqual({
      ok: false,
      reason: "too_soon",
    });
  });
  it("agrees with getAvailableSlots for every offered slot", () => {
    const ctx = baseCtx({ busy: [{ staffId: "amel", start: at(`${MON}T16:00`), end: at(`${MON}T16:40`) }] });
    for (const s of getAvailableSlots(ctx, service, policy(), MON)) {
      expect(checkBooking(ctx, service, policy(), { staffId: s.staffId, start: s.start }).ok).toBe(true);
    }
  });
});

describe("timezones and DST", () => {
  it("computes wall-clock hours correctly across a DST change (Europe/Paris)", () => {
    // 2027-03-28: clocks jump 02:00 → 03:00 in Paris. Opening hours 09:00–12:00 local must still be 3 h.
    const ctx = baseCtx({ timezone: "Europe/Paris", openingHours: { "7": [{ start: "09:00", end: "12:00" }] } });
    const [i] = businessIntervals(ctx, "2027-03-28");
    expect(i && new Date(i.start).toISOString()).toBe("2027-03-28T07:00:00.000Z"); // UTC+2 after the change
    expect(i && (i.end - i.start) / 3_600_000).toBe(3);
  });
  it("dayRange is the local day", () => {
    const r = dayRange(MON, TZ);
    expect(new Date(r.start).toISOString()).toBe("2026-12-06T23:00:00.000Z");
    expect((r.end - r.start) / 3_600_000).toBe(24);
    expect(() => dayRange("2026-13-01", TZ)).toThrow(RangeError);
  });
});

describe("lockIds", () => {
  it("returns one UTC-keyed id per 5 minutes over [start, blockedUntil)", () => {
    const ids = lockIds("amel", at(`${MON}T09:00`), at(`${MON}T09:40`));
    expect(ids).toHaveLength(8);
    expect(ids[0]).toBe("amel_202612070800");
    expect(ids.at(-1)).toBe("amel_202612070835");
  });
  it("overlapping bookings share at least one lock id", () => {
    const a = lockIds("amel", at(`${MON}T10:00`), at(`${MON}T10:40`));
    const b = lockIds("amel", at(`${MON}T10:35`), at(`${MON}T11:15`));
    expect(a.some((id) => b.includes(id))).toBe(true);
    const c = lockIds("amel", at(`${MON}T10:40`), at(`${MON}T11:20`));
    expect(a.some((id) => c.includes(id))).toBe(false);
  });
  it("rejects misaligned or empty ranges", () => {
    expect(() => lockIds("amel", at(`${MON}T10:01`), at(`${MON}T10:40`))).toThrow(RangeError);
    expect(() => lockIds("amel", at(`${MON}T10:00`), at(`${MON}T10:00`))).toThrow(RangeError);
  });
});
