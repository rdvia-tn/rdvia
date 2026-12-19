import { describe, expect, it } from "vitest";
import { BUSINESS_NOTIFICATION_ACTIONS, isBusinessNotificationAction, notificationAudience } from "./notifications.js";

describe("notificationAudience", () => {
  it("tells the whole team about bookings and the team", () => {
    expect(notificationAudience("appointment.create")).toBe("team");
    expect(notificationAudience("appointment.cancelled")).toBe("team");
    expect(notificationAudience("member.add")).toBe("team");
  });

  it("tells only the owner about settings, billing, client data and support access", () => {
    expect(notificationAudience("service.update")).toBe("owners");
    expect(notificationAudience("invoice.paid")).toBe("owners");
    expect(notificationAudience("client.delete")).toBe("owners");
    expect(notificationAudience("support.open")).toBe("owners");
  });

  it("leaves plumbing out", () => {
    for (const action of ["client.create", "payment.create", "member.setNotifications", "call.recordingUrl", "x"]) {
      expect(notificationAudience(action)).toBeNull();
    }
  });

  it("does not take inherited object keys for actions", () => {
    expect(isBusinessNotificationAction("toString")).toBe(false);
    expect(isBusinessNotificationAction("constructor")).toBe(false);
  });

  it("lists every action once", () => {
    expect(new Set(BUSINESS_NOTIFICATION_ACTIONS).size).toBe(BUSINESS_NOTIFICATION_ACTIONS.length);
    expect(BUSINESS_NOTIFICATION_ACTIONS.every(isBusinessNotificationAction)).toBe(true);
  });
});
