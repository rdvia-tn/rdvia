// Integration tests for the Google Calendar sync (ADR-0024): the sync function against the emulators with a fake
// calendar. The Google adapter is not under test here.
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import type { Actor, DomainCtx } from "../src/deps.js";
import { reschedule } from "../src/domain/booking.js";
import { syncAppointment } from "../src/domain/calendar.js";
import { RetryableError } from "../src/tasks.js";
import { at, book, call, db, FakeCalendar, makeDeps, NOW, setupBusiness, silent } from "./helpers.js";

const d = makeDeps();
const ctx = (actor: Actor = { type: "ai" }): DomainCtx => ({
  ...d,
  actor,
  correlationId: randomUUID(),
  log: silent,
});

/** Google's rule for an event id chosen by the client: base32hex characters, 5 to 1024 of them. */
const GOOGLE_EVENT_ID = /^[0-9a-v]{5,1024}$/;

let calendar: FakeCalendar;
beforeEach(() => {
  d.setNow(NOW);
  calendar = new FakeCalendar();
});

type Business = Awaited<ReturnType<typeof setupBusiness>>;
const sync = (b: Business, appointmentId: string) =>
  syncAppointment(ctx(), calendar, { businessId: b.businessId, appointmentId, calendarId: "cal_1" });

describe("syncAppointment", () => {
  it("writes a confirmed appointment to the calendar with the service, the client and the time", async () => {
    const b = await setupBusiness();
    // Monday 7 December 2026, 10:00 in Tunis (UTC+1): a 30-minute service.
    const { appointmentId } = await book(b.owner, b, "2026-12-07T10:00");

    const result = await sync(b, appointmentId);

    expect(result).toEqual({ action: "upserted" });
    expect(calendar.calls).toHaveLength(1);
    const [written] = calendar.calls;
    expect(written).toMatchObject({ type: "upsert", calendarId: "cal_1" });
    expect(written?.eventId).toMatch(GOOGLE_EVENT_ID);
    expect([...calendar.events.values()]).toEqual([
      {
        summary: "Détartrage · Sami",
        start: { dateTime: "2026-12-07T09:00:00.000Z", timeZone: "Africa/Tunis" },
        end: { dateTime: "2026-12-07T09:30:00.000Z", timeZone: "Africa/Tunis" },
        extendedProperties: {
          private: { rdviaAppointmentId: appointmentId, rdviaBusinessId: b.businessId, rdviaStatus: "confirmed" },
        },
      },
    ]);
  });

  it("replaces the event when the appointment is moved, instead of adding a second one", async () => {
    const b = await setupBusiness();
    const { appointmentId } = await book(b.owner, b, "2026-12-07T10:00");
    await sync(b, appointmentId);

    await reschedule(ctx({ type: "member", uid: b.owner.uid }), b.businessId, {
      appointmentId,
      start: at("2026-12-07T11:00"),
      staffId: null,
      applyClientLimits: false,
    });
    await sync(b, appointmentId);

    expect(calendar.events.size).toBe(1);
    expect([...calendar.events.values()][0]?.start.dateTime).toBe("2026-12-07T10:00:00.000Z");
    expect(new Set(calendar.calls.map((c) => c.eventId)).size).toBe(1);
  });

  it("deletes the event when the appointment is cancelled", async () => {
    const b = await setupBusiness();
    const { appointmentId } = await book(b.owner, b, "2026-12-07T10:00");
    await sync(b, appointmentId);
    const eventId = calendar.calls[0]?.eventId;

    await call(b.owner, {
      type: "appointment.setStatus",
      businessId: b.businessId,
      appointmentId,
      status: "cancelled",
    });
    const result = await sync(b, appointmentId);

    expect(result).toEqual({ action: "deleted" });
    expect(calendar.calls.at(-1)).toEqual({ type: "delete", calendarId: "cal_1", eventId });
    expect(calendar.events.size).toBe(0);
  });

  it("keeps the event of an appointment that was completed, with its new status", async () => {
    const b = await setupBusiness();
    const { appointmentId } = await book(b.owner, b, "2026-12-07T10:00");
    await sync(b, appointmentId);

    await call(b.owner, {
      type: "appointment.setStatus",
      businessId: b.businessId,
      appointmentId,
      status: "completed",
    });
    const result = await sync(b, appointmentId);

    expect(result).toEqual({ action: "upserted" });
    expect(calendar.events.size).toBe(1);
    expect([...calendar.events.values()][0]?.extendedProperties.private.rdviaStatus).toBe("completed");
  });

  it("removes the event of an appointment that no longer exists", async () => {
    const b = await setupBusiness();

    const result = await sync(b, "gone");

    expect(result).toEqual({ action: "deleted" });
    expect(calendar.calls).toEqual([
      { type: "delete", calendarId: "cal_1", eventId: expect.stringMatching(GOOGLE_EVENT_ID) as string },
    ]);
  });

  it("asks the task queue to retry when the calendar has a temporary problem", async () => {
    const b = await setupBusiness();
    const { appointmentId } = await book(b.owner, b, "2026-12-07T10:00");
    calendar.next.push({ ok: false, retryable: true, code: "rateLimitExceeded" });

    await expect(sync(b, appointmentId)).rejects.toBeInstanceOf(RetryableError);
    // The retry finds a calendar that works and writes the event once.
    await expect(sync(b, appointmentId)).resolves.toEqual({ action: "upserted" });
    expect(calendar.events.size).toBe(1);
  });

  it("reports a permanent failure without retrying, for example when the owner removed the access", async () => {
    const b = await setupBusiness();
    const { appointmentId } = await book(b.owner, b, "2026-12-07T10:00");
    calendar.next.push({ ok: false, retryable: false, code: "invalid_grant" });

    await expect(sync(b, appointmentId)).resolves.toEqual({ action: "failed", code: "invalid_grant" });
    expect(calendar.events.size).toBe(0);
  });

  it("reports an appointment that cannot be a valid event instead of retrying it", async () => {
    const b = await setupBusiness();
    const { appointmentId } = await book(b.owner, b, "2026-12-07T10:00");
    await db.doc(`businesses/${b.businessId}`).update({ timezone: "Mars/Olympus" });

    await expect(sync(b, appointmentId)).resolves.toEqual({ action: "failed", code: "invalid_appointment" });
    expect(calendar.calls).toHaveLength(0);
  });
});
