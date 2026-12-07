import { Timestamp } from "firebase/firestore";
import { nextStatuses, pickBusiness, pushTarget, replyState, rolesFromClaims } from "./logic";

describe("rolesFromClaims", () => {
  it("keeps owner and staff roles only", () => {
    expect(rolesFromClaims({ r: { b1: "owner", b2: "staff", b3: "admin", b4: 1 } })).toEqual({
      b1: "owner",
      b2: "staff",
    });
  });
  it("is empty without the claim", () => {
    expect(rolesFromClaims({})).toEqual({});
    expect(rolesFromClaims({ r: "owner" })).toEqual({});
  });
});

describe("pickBusiness", () => {
  it("keeps the saved business while the member still has a role in it", () => {
    expect(pickBusiness({ a: "staff", b: "owner" }, "b")).toBe("b");
  });
  it("falls back to the first business id", () => {
    expect(pickBusiness({ z: "staff", a: "owner" }, "gone")).toBe("a");
    expect(pickBusiness({}, null)).toBeNull();
  });
});

describe("pushTarget", () => {
  it("opens the conversation of an attention push", () => {
    expect(pushTarget({ kind: "attention", businessId: "b1", conversationId: "c1" })).toEqual({
      businessId: "b1",
      path: "/conversation/c1",
    });
  });
  it("opens the appointment of a booking push", () => {
    expect(pushTarget({ kind: "booking", businessId: "b1", appointmentId: "a1" })).toEqual({
      businessId: "b1",
      path: "/appointment/a1",
    });
  });
  it("ignores anything else, including ids that would change the route", () => {
    expect(pushTarget(null)).toBeNull();
    expect(pushTarget({ kind: "attention", businessId: "b1" })).toBeNull();
    expect(pushTarget({ kind: "booking", businessId: "b1", conversationId: "c1" })).toBeNull();
    expect(pushTarget({ kind: "attention", businessId: "b1", conversationId: "../settings" })).toBeNull();
    expect(pushTarget({ kind: "attention", businessId: 7, conversationId: "c1" })).toBeNull();
    expect(pushTarget({ kind: "other", businessId: "b1", conversationId: "c1" })).toBeNull();
  });
});

describe("nextStatuses", () => {
  it("never offers pending_deposit and nothing after a final status", () => {
    expect(nextStatuses("pending_deposit")).toEqual(["confirmed", "cancelled"]);
    expect(nextStatuses("confirmed")).toEqual(["cancelled", "completed", "no_show"]);
    expect(nextStatuses("cancelled")).toEqual([]);
  });
});

describe("replyState", () => {
  const now = Date.UTC(2026, 11, 7, 12);
  it("is open for 24 hours after the client's last message", () => {
    const state = replyState(
      { clientPhone: "+21620000000", lastInboundAt: Timestamp.fromMillis(now - 3_600_000) },
      now,
    );
    expect(state).toEqual({ kind: "open", closesAt: now - 3_600_000 + 24 * 3_600_000 });
  });
  it("is closed after the window and without a recipient", () => {
    expect(
      replyState({ clientPhone: "+21620000000", lastInboundAt: Timestamp.fromMillis(now - 25 * 3_600_000) }, now),
    ).toEqual({ kind: "closed" });
    expect(replyState({ clientPhone: null, lastInboundAt: null }, now)).toEqual({ kind: "noRecipient" });
  });
});
