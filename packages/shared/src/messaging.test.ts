import { describe, expect, it } from "vitest";
import { commandSchema, OWNER_ONLY_COMMANDS } from "./commands.js";
import {
  CUSTOMER_SERVICE_WINDOW_MS,
  MAX_TEXT_LENGTH,
  canSend,
  type OutboundContent,
  preview,
  retentionExpiry,
  serviceWindow,
  shouldAdvanceStatus,
} from "./messaging.js";

const NOW = Date.parse("2026-12-06T10:00:00Z");
const HOUR = 3_600_000;

describe("serviceWindow", () => {
  it("is closed when the client never wrote", () => {
    expect(serviceWindow(null, NOW)).toEqual({ open: false, closesAt: null });
  });
  it("is open for 24 hours after the last inbound message", () => {
    expect(serviceWindow(NOW - 23 * HOUR, NOW)).toEqual({ open: true, closesAt: NOW + HOUR });
    expect(serviceWindow(NOW - 1, NOW).open).toBe(true);
  });
  it("closes exactly 24 hours later", () => {
    expect(serviceWindow(NOW - CUSTOMER_SERVICE_WINDOW_MS, NOW).open).toBe(false);
    expect(serviceWindow(NOW - 25 * HOUR, NOW).open).toBe(false);
  });
});

describe("canSend", () => {
  const open = serviceWindow(NOW - HOUR, NOW);
  const closed = serviceWindow(NOW - 30 * HOUR, NOW);
  const template: OutboundContent = { kind: "template", name: "reminder", language: "fr", params: ["10:00"] };

  it("allows text inside the window", () => {
    expect(canSend({ kind: "text", text: "Bonjour" }, open)).toEqual({ ok: true });
  });
  it("refuses text outside the window, or when the client never wrote", () => {
    expect(canSend({ kind: "text", text: "Bonjour" }, closed)).toEqual({ ok: false, reason: "window_closed" });
    expect(canSend({ kind: "text", text: "Bonjour" }, serviceWindow(null, NOW))).toEqual({
      ok: false,
      reason: "window_closed",
    });
  });
  it("allows templates at any time", () => {
    expect(canSend(template, closed)).toEqual({ ok: true });
  });
  it("refuses empty and over-long text", () => {
    expect(canSend({ kind: "text", text: "  " }, open)).toEqual({ ok: false, reason: "empty" });
    expect(canSend({ kind: "text", text: "x".repeat(MAX_TEXT_LENGTH + 1) }, open)).toEqual({
      ok: false,
      reason: "too_long",
    });
  });
});

describe("delivery status ordering", () => {
  it("only moves forward, and failed wins", () => {
    expect(shouldAdvanceStatus("sent", "delivered")).toBe(true);
    expect(shouldAdvanceStatus("read", "delivered")).toBe(false);
    expect(shouldAdvanceStatus("sent", "sent")).toBe(false);
    expect(shouldAdvanceStatus("read", "failed")).toBe(true);
    expect(shouldAdvanceStatus("failed", "read")).toBe(false);
  });
});

describe("helpers", () => {
  it("previews collapse whitespace and truncate", () => {
    expect(preview("  a\n\n b  ")).toBe("a b");
    expect(preview("x".repeat(100), 10)).toBe(`${"x".repeat(9)}…`);
  });
  it("retention expiry adds days", () => {
    expect(retentionExpiry(NOW, 1)).toBe(NOW + 24 * HOUR);
  });
});

describe("messaging and team commands", () => {
  it("accept a staff reply within the length limit", () => {
    const ok = commandSchema.safeParse({
      type: "conversation.reply",
      businessId: "b1",
      conversationId: "c1",
      text: "Ok",
    });
    expect(ok.success).toBe(true);
    const long = commandSchema.safeParse({
      type: "conversation.reply",
      businessId: "b1",
      conversationId: "c1",
      text: "x".repeat(MAX_TEXT_LENGTH + 1),
    });
    expect(long.success).toBe(false);
  });
  it("normalise invitation emails and allow open invitations", () => {
    const r = commandSchema.parse({ type: "invitation.create", businessId: "b1", email: " Amel@Example.TN " });
    expect(r).toMatchObject({ email: "amel@example.tn" });
    expect(commandSchema.safeParse({ type: "invitation.create", businessId: "b1", email: null }).success).toBe(true);
    expect(commandSchema.safeParse({ type: "invitation.create", businessId: "b1", email: "nope" }).success).toBe(false);
  });
  it("invitation.accept has no top-level businessId (no membership check) and needs a well-formed token", () => {
    const cmd = {
      type: "invitation.accept",
      invitation: { businessId: "b1", invitationId: "i1" },
      token: "a".repeat(43),
    };
    const parsed = commandSchema.parse(cmd);
    expect("businessId" in parsed).toBe(false);
    expect(commandSchema.safeParse({ ...cmd, token: "short" }).success).toBe(false);
  });
  it("team management is owner-only, conversations are open to staff", () => {
    expect(OWNER_ONLY_COMMANDS.has("invitation.create")).toBe(true);
    expect(OWNER_ONLY_COMMANDS.has("member.remove")).toBe(true);
    expect(OWNER_ONLY_COMMANDS.has("conversation.reply")).toBe(false);
    expect(OWNER_ONLY_COMMANDS.has("conversation.setMode")).toBe(false);
  });
});
