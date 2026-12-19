import { describe, expect, it } from "vitest";
import { exportFileName, exportJson, hasActiveAppointment, matchesSearch } from "./logic";

const client = { name: "Hélène Ben Salah", phone: "+21620123456" };

describe("clients logic", () => {
  it("shows every client when the search is empty", () => {
    expect(matchesSearch(client, "")).toBe(true);
    expect(matchesSearch(client, "   ")).toBe(true);
  });

  it("matches the name ignoring case and accents", () => {
    expect(matchesSearch(client, "helene")).toBe(true);
    expect(matchesSearch(client, "BEN sal")).toBe(true);
    expect(matchesSearch(client, "karim")).toBe(false);
  });

  it("matches Arabic names", () => {
    expect(matchesSearch({ name: "سارة بن علي", phone: "+21620123456" }, "بن علي")).toBe(true);
  });

  it("matches part of the phone number whatever the formatting", () => {
    expect(matchesSearch(client, "20 123")).toBe(true);
    expect(matchesSearch(client, "+216-20")).toBe(true);
    expect(matchesSearch(client, "99")).toBe(false);
  });

  it("does not match every phone on a term without digits", () => {
    expect(matchesSearch(client, "+-")).toBe(false);
  });

  it("names the export from the id and the date only", () => {
    expect(exportFileName("abc123", new Date("2026-12-14T10:00:00Z"))).toBe("rdvia-client-abc123-2026-12-14.json");
  });

  it("writes the export as indented JSON", () => {
    expect(exportJson({ a: 1 })).toBe('{\n  "a": 1\n}');
  });

  it("counts an appointment as active when it is confirmed or waiting for its deposit", () => {
    expect(hasActiveAppointment([{ status: "confirmed" }])).toBe(true);
    expect(hasActiveAppointment([{ status: "cancelled" }, { status: "pending_deposit" }])).toBe(true);
    expect(hasActiveAppointment([{ status: "cancelled" }, { status: "completed" }, { status: "no_show" }])).toBe(false);
    expect(hasActiveAppointment([])).toBe(false);
  });
});
