import { beforeEach, describe, expect, it } from "vitest";
import { activityItems, isUnread, NOTHING_SEEN, readSeen, seenNow, timeAgo, todaySummary, writeSeen } from "./activity";

const ts = (ms: number) => ({ toMillis: () => ms });
const H = 3_600_000;
const NOW = 100 * H;

function conversation(id: string, at: number, profileName: string | null = "Lina") {
  return { id, lastMessageAt: ts(at), profileName, clientPhone: null } as never;
}
function booking(id: string, createdAt: number, by: "ai" | "client" | "member", status = "confirmed") {
  return {
    id,
    createdAt: ts(createdAt),
    startAt: ts(NOW + 24 * H),
    createdBy: by === "member" ? { type: "member", uid: "u1" } : { type: by },
    status,
    clientName: "Sami",
    serviceId: "s1",
  } as never;
}

describe("activityItems", () => {
  it("lists clients waiting and the assistant's bookings, newest first", () => {
    const items = activityItems(
      [conversation("c1", NOW - 3 * H)],
      [booking("a1", NOW - H, "ai"), booking("a2", NOW - 5 * H, "client")],
      null,
      NOW,
    );
    expect(items.map((i) => i.id)).toEqual(["booking:a1", "attention:c1", "booking:a2"]);
    expect(items[1]).toMatchObject({ kind: "attention", href: "/inbox/c1", name: "Lina" });
  });

  it("leaves out bookings a member typed in and cancelled ones", () => {
    const items = activityItems([], [booking("a1", NOW, "member"), booking("a2", NOW, "ai", "cancelled")], null, NOW);
    expect(items).toEqual([]);
  });

  it("puts the billing reminder first", () => {
    const items = activityItems([conversation("c1", NOW)], [], { kind: "pastDue", date: NOW + 48 * H }, NOW);
    expect(items[0]).toMatchObject({
      kind: "billing",
      href: "/billing",
      id: `billing:pastDue:${String(NOW + 48 * H)}`,
    });
  });
});

describe("what is unread", () => {
  const items = activityItems(
    [conversation("c1", NOW - H)],
    [booking("a1", NOW - 2 * H, "ai")],
    { kind: "suspended" },
    NOW,
  );

  it("is everything the first time", () => {
    expect(items.filter((i) => isUnread(i, NOTHING_SEEN))).toHaveLength(3);
  });

  it("is only what came after the list was opened, and a new billing reminder", () => {
    const seen = seenNow(items, NOW - 90 * 60_000);
    expect(items.filter((i) => isUnread(i, seen)).map((i) => i.id)).toEqual(["attention:c1"]);
    const later = activityItems([], [], { kind: "pastDue", date: NOW }, NOW);
    expect(isUnread(later[0] as never, seen)).toBe(true);
  });
});

describe("what was seen, on this device", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("is kept per business", () => {
    writeSeen("b1", { at: 42, billing: "billing:suspended:" });
    expect(readSeen("b1")).toEqual({ at: 42, billing: "billing:suspended:" });
    expect(readSeen("b2")).toEqual(NOTHING_SEEN);
  });

  it("starts again from a broken value", () => {
    window.localStorage.setItem("rdvia.notifications.b1", "{not json");
    expect(readSeen("b1")).toEqual(NOTHING_SEEN);
    window.localStorage.setItem("rdvia.notifications.b1", JSON.stringify({ at: "soon" }));
    expect(readSeen("b1")).toEqual(NOTHING_SEEN);
  });
});

describe("timeAgo", () => {
  it("says minutes, hours, then days", () => {
    expect(timeAgo(NOW - 5 * 60_000, NOW, "en")).toBe("5 min. ago");
    expect(timeAgo(NOW - 3 * H, NOW, "en")).toBe("3 hr. ago");
    expect(timeAgo(NOW - 30 * H, NOW, "en")).toBe("yesterday");
  });
});

describe("todaySummary", () => {
  const at = (h: number, m = 0) => (h * 60 + m) * 60_000;
  const appt = (id: string, h: number, status = "confirmed") =>
    ({ id, status, startAt: ts(at(h)), endAt: ts(at(h) + 45 * 60_000) }) as never as {
      id: string;
      status: "confirmed" | "completed" | "cancelled" | "no_show" | "pending_deposit";
      startAt: { toMillis(): number };
      endAt: { toMillis(): number };
    };

  it("takes the first appointment that has not started as the next one", () => {
    const s = todaySummary([appt("a", 9, "completed"), appt("b", 10), appt("c", 11)], at(10, 15));
    expect(s.next?.id).toBe("c");
    expect(s.upcoming.map((a) => a.id)).toEqual(["b", "c"]);
  });

  it("falls back to the one in progress", () => {
    expect(todaySummary([appt("b", 10)], at(10, 15)).next?.id).toBe("b");
  });

  it("leaves out cancelled ones, and done or no-show ones from what is to come", () => {
    const s = todaySummary([appt("a", 9, "cancelled"), appt("b", 11, "no_show"), appt("c", 12)], at(8));
    expect(s.todays.map((a) => a.id)).toEqual(["b", "c"]);
    expect(s.upcoming.map((a) => a.id)).toEqual(["c"]);
  });

  it("has no next one once the day is over", () => {
    expect(todaySummary([appt("a", 9)], at(20)).next).toBeUndefined();
  });
});
