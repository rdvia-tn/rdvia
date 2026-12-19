/**
 * What the calendar sync knows about one appointment. Deliberately small: it has no phone number, no e-mail and
 * no reason category, so none of them can end up in the owner's Google Calendar (ADR-0024).
 */
export interface CalendarAppointment {
  appointmentId: string;
  businessId: string;
  serviceName: string;
  /** Null once the client was deleted and the appointment anonymised. */
  clientName: string | null;
  startMs: number;
  endMs: number;
  /** IANA name of the business's timezone, for example Africa/Tunis. */
  timezone: string;
  /** The appointment's status, kept on the event so a later sync can tell what it last wrote. */
  status: string;
}

/**
 * The part of a Google Calendar event resource we write
 * (https://developers.google.com/workspace/calendar/api/v3/reference/events). `status` is not set on purpose:
 * the sync deletes the event of a cancelled appointment instead.
 */
export interface CalendarEvent {
  summary: string;
  start: { dateTime: string; timeZone: string };
  end: { dateTime: string; timeZone: string };
  /** Our ids, to find the event again. The private map is only visible to our own app. */
  extendedProperties: { private: Record<string, string> };
}

/** One line, no control characters, single spaces. */
const oneLine = (text: string): string => text.replace(/[\p{Cc}\s]+/gu, " ").trim();

function titleOf(appointment: CalendarAppointment): string {
  const service = oneLine(appointment.serviceName);
  const client = appointment.clientName === null ? "" : oneLine(appointment.clientName);
  return client === "" ? service : `${service} · ${client}`;
}

/**
 * Turn an appointment into the event to write to the owner's calendar. Throws `RangeError` for an appointment
 * that cannot be a valid event (it ends when it starts or before, a time that is not a date, an unknown
 * timezone): the sync then records a permanent failure instead of retrying or writing a wrong event.
 */
export function appointmentToEvent(appointment: CalendarAppointment): CalendarEvent {
  const timeZone = appointment.timezone;
  // Throws RangeError for a name outside the IANA database.
  new Intl.DateTimeFormat("en", { timeZone });
  if (!(appointment.endMs > appointment.startMs)) {
    throw new RangeError("An appointment must end after it starts");
  }
  return {
    summary: titleOf(appointment),
    start: { dateTime: new Date(appointment.startMs).toISOString(), timeZone },
    end: { dateTime: new Date(appointment.endMs).toISOString(), timeZone },
    extendedProperties: {
      private: {
        rdviaAppointmentId: appointment.appointmentId,
        rdviaBusinessId: appointment.businessId,
        rdviaStatus: appointment.status,
      },
    },
  };
}
