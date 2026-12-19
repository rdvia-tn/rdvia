import type { Timestamp } from "firebase-admin/firestore";
import { appointmentToEvent, type CalendarEvent, type CalendarProvider, type CalendarResult } from "@rdvia/calendar";
import type { AppointmentRecord, ServiceRecord } from "@rdvia/shared";
import type { DomainCtx } from "../deps.js";
import { nameIn } from "../messaging/context.js";
import { paths, sha256 } from "../paths.js";
import { RetryableError } from "../tasks.js";
import { loadBusiness } from "./schedule.js";

/** Payload of the calendar sync task: ids only, never an appointment's content. */
export interface CalendarSyncTask {
  businessId: string;
  appointmentId: string;
  /** The calendar to write to, resolved by the caller from the business's connection. */
  calendarId: string;
}

/**
 * `failed` is permanent (the owner removed Rdvia's access, the appointment cannot be a valid event): the task must
 * not be retried, and the caller decides what to show the owner. Temporary failures throw `RetryableError`.
 */
export type CalendarSyncResult = { action: "upserted" | "deleted" } | { action: "failed"; code: string };

/**
 * The id of an appointment's event, the same on every sync: a retry replaces the event instead of adding a second
 * one. SHA-256 hex only uses characters Google accepts in an event id chosen by the client (base32hex, 5 to 1024
 * characters, https://developers.google.com/workspace/calendar/api/v3/reference/events/insert) and keeps the
 * appointment id out of the calendar's own ids.
 */
export const calendarEventId = (businessId: string, appointmentId: string): string =>
  sha256(`${businessId}/${appointmentId}`);

function settle(result: CalendarResult, action: "upserted" | "deleted"): CalendarSyncResult {
  if (result.ok) return { action };
  if (result.retryable) throw new RetryableError(`Calendar provider error: ${result.code}`);
  return { action: "failed", code: result.code };
}

/**
 * Bring one appointment's event in line with the appointment (ADR-0024). Runs as a background task after booking,
 * never from the agent, and is safe to repeat. A cancelled appointment, or one that no longer exists, has its event
 * deleted; every other status keeps the event, with the status in its private properties.
 */
export async function syncAppointment(
  ctx: DomainCtx,
  calendar: CalendarProvider,
  task: CalendarSyncTask,
): Promise<CalendarSyncResult> {
  const eventId = calendarEventId(task.businessId, task.appointmentId);
  const p = paths(ctx.db, task.businessId);
  const appt = (await p.appointments.doc(task.appointmentId).get()).data() as AppointmentRecord<Timestamp> | undefined;
  if (!appt || appt.status === "cancelled") {
    return settle(await calendar.deleteEvent({ calendarId: task.calendarId, eventId }), "deleted");
  }

  const [business, serviceSnap] = await Promise.all([loadBusiness(p), p.services.doc(appt.serviceId).get()]);
  const service = serviceSnap.data() as ServiceRecord<Timestamp> | undefined;
  let event: CalendarEvent;
  try {
    event = appointmentToEvent({
      appointmentId: task.appointmentId,
      businessId: task.businessId,
      serviceName: service ? nameIn(service.name, business.defaultLanguage) : "",
      clientName: appt.clientName,
      startMs: appt.startAt.toMillis(),
      endMs: appt.endAt.toMillis(),
      timezone: business.timezone,
      status: appt.status,
    });
  } catch (err) {
    if (err instanceof RangeError) {
      ctx.log.warn("calendar sync skipped: invalid appointment", { appointmentId: task.appointmentId });
      return { action: "failed", code: "invalid_appointment" };
    }
    throw err;
  }
  return settle(await calendar.upsertEvent({ calendarId: task.calendarId, eventId, event }), "upserted");
}
