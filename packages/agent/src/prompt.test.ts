import { describe, expect, it } from "vitest";
import { LANGUAGES } from "@rdvia/shared";
import { business, turn } from "./test-fixtures.js";
import {
  FALLBACK_REPLY,
  formatDinars,
  INSTRUCTIONS,
  renderBusinessContext,
  renderTurnContext,
  VOICE_RULES,
} from "./prompt.js";
import { toolInputSchemas, toolSpecs } from "./tools.js";

describe("business context", () => {
  const text = renderBusinessContext(business);
  it("lists hours per weekday, services with prices and deposits, staff and reason categories", () => {
    expect(text).toContain("Mon 09:00-13:00, 15:00-19:00; Tue closed");
    expect(text).toContain("Sat 09:00-13:00; Sun closed");
    expect(text).toContain("- svc_clean | Détartrage / تنظيف | 30 min | 60 DT | deposit none");
    expect(text).toContain("- svc_ortho | Orthodontie | 45 min | 150.500 DT | deposit 20% (30.100 DT)");
    expect(text).toContain("- st_amel | Dr Amel | svc_clean, svc_ortho");
    expect(text).toContain("Exceptions: Aïd 2027-03-20..2027-03-21 closed.");
    expect(text).toContain("Reason categories: checkup, cleaning");
  });
  it("is deterministic (cache-friendly) and omits empty sections", () => {
    expect(renderBusinessContext(business)).toBe(text);
    const [first] = business.services;
    if (!first) throw new Error("fixture");
    const minimal = renderBusinessContext({
      ...business,
      phone: null,
      exceptions: [],
      services: [{ ...first, deposit: { type: "fixed", amountMillimes: 10_000 } }],
    });
    expect(minimal).not.toContain("Exceptions");
    expect(minimal).not.toContain("Business phone");
    expect(minimal).toContain("deposit 10 DT");
  });
  it("renders special-hours exceptions", () => {
    const t = renderBusinessContext({
      ...business,
      exceptions: [
        {
          label: "Ramadan",
          from: "2027-02-08",
          to: "2027-03-09",
          closed: false,
          intervals: [{ start: "10:00", end: "15:00" }],
        },
      ],
    });
    expect(t).toContain("Ramadan 2027-02-08..2027-03-09 10:00-15:00");
  });
});

describe("turn context", () => {
  it("says when the phone number is unknown and lists upcoming appointments", () => {
    const t = renderTurnContext({
      ...turn,
      client: { ...turn.client, phoneKnown: false, knownName: "Sami B." },
      upcoming: [
        {
          appointmentId: "a1",
          service: "Détartrage",
          staff: "Dr Amel",
          localStart: "2026-12-08 10:00",
          status: "confirmed",
        },
      ],
    });
    expect(t).toContain("UNKNOWN (ask for it before booking)");
    expect(t).toContain("name on file Sami B.");
    expect(t).toContain("- a1 | Détartrage | Dr Amel | 2026-12-08 10:00 | confirmed");
    expect(renderTurnContext(turn)).toContain("upcoming appointments: none");
  });

  it("adds the spoken-reply rules on calls only", () => {
    expect(renderTurnContext({ ...turn, channel: "voice" }).startsWith(VOICE_RULES)).toBe(true);
    expect(renderTurnContext(turn)).not.toContain("voice call");
    expect(renderTurnContext({ ...turn, channel: "chat" })).not.toContain("voice call");
    expect(VOICE_RULES).toContain("Never read a payment link aloud");
  });
});

describe("tools", () => {
  it("exposes the seven receptionist tools with object schemas and no regex noise", () => {
    expect(toolSpecs.map((t) => t.name)).toEqual([
      "get_business_info",
      "check_availability",
      "create_booking",
      "reschedule_booking",
      "cancel_booking",
      "request_deposit",
      "handoff_to_human",
    ]);
    for (const t of toolSpecs) {
      expect(t.inputSchema).toMatchObject({ type: "object", additionalProperties: false });
      expect(JSON.stringify(t.inputSchema)).not.toMatch(/"pattern"|"format"|\$schema/);
    }
  });
  it("never lets the model choose the business or the client", () => {
    for (const schema of Object.values(toolInputSchemas)) {
      const keys = Object.keys(schema.shape);
      expect(keys).not.toContain("business_id");
      expect(keys).not.toContain("client_id");
    }
  });
  it("validates formats the model-facing schema leaves out", () => {
    expect(
      toolInputSchemas.check_availability.safeParse({ service_id: "s", date: "07/12/2026", staff_id: null }).success,
    ).toBe(false);
    expect(toolInputSchemas.cancel_booking.safeParse({ appointment_id: "../x" }).success).toBe(false);
  });
});

describe("helpers", () => {
  it("formats dinars", () => {
    expect(formatDinars(60_000)).toBe("60 DT");
    expect(formatDinars(1_500)).toBe("1.500 DT");
  });
  it("has a fallback reply for every language", () => {
    for (const l of LANGUAGES) expect(FALLBACK_REPLY[l].length).toBeGreaterThan(10);
  });
});

describe("reminders opt-in and deposits", () => {
  it("asks for an explicit WhatsApp opt-in and sends the deposit link", () => {
    expect(INSTRUCTIONS).toContain("reminders_opt_in");
    expect(INSTRUCTIONS).toContain("request_deposit");
    const booking = toolSpecs.find((t) => t.name === "create_booking");
    expect(booking?.inputSchema.required).toContain("reminders_opt_in");
    expect(toolInputSchemas.create_booking.shape.reminders_opt_in.safeParse("yes").success).toBe(false);
  });
});
