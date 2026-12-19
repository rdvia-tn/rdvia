import type { CalendarEvent } from "./event.js";

/** What a calendar provider answers. Never carries event titles or client data. */
export type CalendarResult =
  | { ok: true }
  | {
      ok: false;
      /** Worth retrying later (rate limit, provider outage, network). */
      retryable: boolean;
      /** Provider error code as a string. */
      code: string;
    };

/**
 * Transport for one calendar service. Adapters translate to the provider's API and nothing else: they do not decide
 * what goes into an event (see `appointmentToEvent`) and never log event titles or client names.
 *
 * Both calls must be safe to repeat, because the sync task is retried: writing the same `eventId` again replaces
 * the event, and deleting an event that does not exist is a success.
 */
export interface CalendarProvider {
  /** Create the event with this id, or replace it if it already exists. */
  upsertEvent(request: { calendarId: string; eventId: string; event: CalendarEvent }): Promise<CalendarResult>;
  /** Delete the event. An event that is already gone is a success. */
  deleteEvent(request: { calendarId: string; eventId: string }): Promise<CalendarResult>;
}
