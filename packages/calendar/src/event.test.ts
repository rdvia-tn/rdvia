import { describe, expect, it } from "vitest";
import { appointmentToEvent, type CalendarAppointment } from "./event.js";

// 21 December 2026, 10:00 to 10:45 in Tunis (UTC+1, no daylight saving).
const appointment: CalendarAppointment = {
  appointmentId: "appt_1",
  businessId: "biz_1",
  serviceName: "Haircut",
  clientName: "Sami Trabelsi",
  startMs: Date.parse("2026-12-21T09:00:00Z"),
  endMs: Date.parse("2026-12-21T09:45:00Z"),
  timezone: "Africa/Tunis",
  status: "confirmed",
};

describe("appointmentToEvent", () => {
  it("turns an appointment into a Google Calendar event with the service, the client and the time", () => {
    expect(appointmentToEvent(appointment)).toEqual({
      summary: "Haircut · Sami Trabelsi",
      start: { dateTime: "2026-12-21T09:00:00.000Z", timeZone: "Africa/Tunis" },
      end: { dateTime: "2026-12-21T09:45:00.000Z", timeZone: "Africa/Tunis" },
      extendedProperties: {
        private: { rdviaAppointmentId: "appt_1", rdviaBusinessId: "biz_1", rdviaStatus: "confirmed" },
      },
    });
  });

  it("shows only the service when the client was deleted and the appointment anonymised", () => {
    const event = appointmentToEvent({ ...appointment, clientName: null });
    expect(event.summary).toBe("Haircut");
  });

  it("keeps the title on one line, because a client's name comes from WhatsApp and is not trusted", () => {
    const event = appointmentToEvent({
      ...appointment,
      serviceName: "Hair\ncut",
      clientName: "Sami\r\n\t  Trabelsi\u0000",
    });
    expect(event.summary).toBe("Hair cut · Sami Trabelsi");
  });

  it("shows only the service when the client's name is blank", () => {
    expect(appointmentToEvent({ ...appointment, clientName: " \n " }).summary).toBe("Haircut");
  });

  it("refuses an appointment that ends before or when it starts", () => {
    expect(() => appointmentToEvent({ ...appointment, endMs: appointment.startMs })).toThrow(RangeError);
    expect(() => appointmentToEvent({ ...appointment, endMs: appointment.startMs - 1 })).toThrow(RangeError);
  });

  it("refuses a time that is not a date", () => {
    expect(() => appointmentToEvent({ ...appointment, startMs: Number.NaN })).toThrow(RangeError);
  });

  it("refuses a timezone that does not exist, instead of writing an event Google would place wrongly", () => {
    expect(() => appointmentToEvent({ ...appointment, timezone: "Mars/Olympus" })).toThrow(RangeError);
  });
});
