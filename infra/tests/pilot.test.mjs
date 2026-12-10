import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { businessChecks, parseDotenv } from "../scripts/readiness-checks.mjs";
import {
  graphClient,
  LANGUAGES,
  listTemplates,
  phoneChecks,
  templatePayload,
  templateStatus,
  validateTemplates,
} from "../scripts/whatsapp-lib.mjs";

const defs = JSON.parse(readFileSync(new URL("../whatsapp/templates.json", import.meta.url), "utf8"));
const TOKEN = "EAAG-secret-token";

/** fetch double: answers by URL, records calls. */
function fakeFetch(routes) {
  const calls = [];
  const fn = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method ?? "GET", headers: init.headers, body: init.body });
    for (const [prefix, answer] of routes) if (String(url).startsWith(prefix)) return answer(init);
    return new Response(JSON.stringify({ error: { message: "unknown path", code: 100 } }), { status: 400 });
  };
  return Object.assign(fn, { calls });
}
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

describe("templates.json", () => {
  it("is valid for every language the functions send in", () => {
    expect(validateTemplates(defs)).toEqual([]);
    expect(defs.templates.map((t) => t.name)).toContain("appointment_reminder");
  });

  it("matches the parameters the reminder task sends, in order", () => {
    const reminder = defs.templates.find((t) => t.name === "appointment_reminder");
    expect(reminder.params).toEqual(["client name", "business name", "service", "day", "time"]);
    const code = readFileSync(new URL("../../services/functions/src/domain/reminders.ts", import.meta.url), "utf8");
    expect(code).toContain("{{1}} client name, {{2}} business, {{3}} service, {{4}} day, {{5}} time");
    expect(code).toMatch(/params: \[client\.name, business\.name, service \? .+?, when\.date, when\.time\]/);
  });

  it("catches broken definitions", () => {
    const broken = structuredClone(defs);
    broken.templates[0].languages.fr.body = "Bonjour {{1}} {{1}}";
    delete broken.templates[0].languages.ar;
    broken.templates[0].name = "Appointment Reminder";
    const errors = validateTemplates(broken);
    expect(errors).toEqual(
      expect.arrayContaining([
        "Appointment Reminder: invalid name",
        "Appointment Reminder/ar: missing",
        expect.stringContaining("Appointment Reminder/fr: body must use"),
      ]),
    );
  });

  it("builds Meta's create payload with positional examples", () => {
    const p = templatePayload(defs.templates[0], "fr");
    expect(p).toMatchObject({ name: "appointment_reminder", language: "fr", category: "UTILITY" });
    expect(p.components).toEqual([
      { type: "BODY", text: expect.stringContaining("{{5}}"), example: { body_text: [expect.any(Array)] } },
    ]);
    expect(p.components[0].example.body_text[0]).toHaveLength(5);
  });
});

describe("Graph client", () => {
  it("sends the token in the header, follows paging, and reports status per language", async () => {
    // Routes match by prefix: the paging URL goes first.
    const ordered = fakeFetch([
      [
        "https://graph.facebook.com/v26.0/123456/message_templates?after=abc",
        () => json({ data: [{ name: "appointment_reminder", language: "ar", status: "REJECTED", rejected_reason: "PROMOTIONAL" }] }),
      ],
      [
        "https://graph.facebook.com/v26.0/123456/message_templates?",
        () =>
          json({
            data: [{ name: "appointment_reminder", language: "fr", status: "APPROVED", category: "UTILITY" }],
            paging: { next: "https://graph.facebook.com/v26.0/123456/message_templates?after=abc" },
          }),
      ],
    ]);
    const c = graphClient({ token: TOKEN, version: "v26.0", fetch: ordered });
    const rows = templateStatus(defs, await listTemplates(c, "123456"));
    expect(ordered.calls).toHaveLength(2);
    expect(ordered.calls[0].headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(ordered.calls[0].url).not.toContain(TOKEN);
    expect(rows).toEqual(
      LANGUAGES.map((language) =>
        expect.objectContaining({
          name: "appointment_reminder",
          language,
          status: { fr: "APPROVED", ar: "REJECTED", en: "MISSING" }[language],
        }),
      ),
    );
    expect(rows.find((r) => r.language === "ar").reason).toBe("PROMOTIONAL");
  });

  it("reports Meta's error without the token and refuses foreign paging URLs", async () => {
    const fetch = fakeFetch([
      ["https://graph.facebook.com/", () => json({ error: { message: "Invalid OAuth access token.", code: 190 } }, 401)],
    ]);
    const c = graphClient({ token: TOKEN, version: "v26.0", fetch });
    const err = await c.get("123456/message_templates").catch((e) => e);
    expect(err.message).toBe("Graph API 401: Invalid OAuth access token. (code 190)");
    expect(err.message).not.toContain(TOKEN);
    expect(() => c.getUrl("https://evil.example/steal")).toThrow("foreign URL");
    expect(() => graphClient({ token: "", version: "v26.0" })).toThrow("WHATSAPP_ACCESS_TOKEN");
    expect(() => graphClient({ token: TOKEN, version: "26" })).toThrow("invalid Graph version");
  });
});

describe("phone number checks", () => {
  it("needs a connected, verified, named number", () => {
    const good = phoneChecks({
      status: "CONNECTED",
      code_verification_status: "VERIFIED",
      name_status: "APPROVED",
      quality_rating: "GREEN",
    });
    expect(good.every((c) => c.ok)).toBe(true);
    const bad = phoneChecks({ status: "PENDING", code_verification_status: "UNVERIFIED", name_status: "DECLINED", quality_rating: "RED" });
    expect(bad.filter((c) => !c.ok).map((c) => c.level)).toEqual(["fail", "fail", "fail", "warn"]);
  });
});

describe("business readiness", () => {
  const ready = {
    businessId: "b1",
    business: {
      onboarded: true,
      timezone: "Africa/Tunis",
      openingHours: { 1: [{ start: "09:00", end: "17:00" }], 7: [] },
      whatsapp: { phoneNumberId: "1065", displayPhone: "+21670000000" },
      settings: { reminderOffsetsMin: [1440, 120] },
    },
    route: { businessId: "b1" },
    ownerClaims: { r: { b1: "owner" } },
    services: [{ id: "s1", active: true }],
    staff: [{ id: "m1", active: true, serviceIds: ["s1"] }],
    params: { REMINDER_TEMPLATE: "appointment_reminder" },
    templateNames: ["appointment_reminder"],
  };

  it("passes a business that is set up", () => {
    expect(businessChecks(ready).filter((c) => !c.ok)).toEqual([]);
  });

  it("names what is missing", () => {
    const failed = (input) => businessChecks(input).filter((c) => !c.ok).map((c) => c.name);
    expect(failed({ ...ready, business: null })).toEqual(["business exists"]);
    expect(failed({ ...ready, route: { businessId: "other" } })).toEqual(["number routes to this business"]);
    expect(failed({ ...ready, staff: [{ id: "m1", active: true, serviceIds: ["gone"] }] })).toEqual(["someone can be booked"]);
    expect(failed({ ...ready, ownerClaims: { r: { b1: "staff" } } })).toEqual(["owner's sign-in has the owner role"]);
    expect(failed({ ...ready, params: { REMINDER_TEMPLATE: "other" } })).toEqual(["reminder template defined"]);
    expect(failed({ ...ready, business: { ...ready.business, whatsapp: null } })).toEqual([
      "WhatsApp number linked",
      "number routes to this business",
    ]);
  });

  it("applies the functions' defaults for reminders", () => {
    const checks = (settings, params = {}) =>
      businessChecks({ ...ready, business: { ...ready.business, settings }, params }).filter((c) => c.name.startsWith("reminder"));
    expect(checks({}).map((c) => [c.ok, c.detail])).toEqual([
      [true, "default offsets"],
      [true, "REMINDER_TEMPLATE appointment_reminder"],
    ]);
    expect(checks({ reminderOffsetsMin: [] })[0]).toMatchObject({ ok: false, level: "warn" });
  });

  it("reads the functions' dotenv parameters", () => {
    expect(parseDotenv('# comment\nREMINDER_TEMPLATE=appointment_reminder\nX="quoted"\n  # KEY=no\n')).toEqual({
      REMINDER_TEMPLATE: "appointment_reminder",
      X: "quoted",
    });
  });
});
