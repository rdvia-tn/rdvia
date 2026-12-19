import { beforeEach, describe, expect, it } from "vitest";
import {
  activityItems,
  eventHref,
  isUnread,
  MAX_ITEMS,
  NOTHING_SEEN,
  readSeen,
  seenNow,
  timeAgo,
  todaySummary,
  writeSeen,
} from "./activity";

const ts = (ms: number) => ({ toMillis: () => ms });
const H = 3_600_000;
const NOW = 100 * H;

function conversation(id: string, at: number, profileName: string | null = "Lina") {
  return { id, lastMessageAt: ts(at), profileName, clientPhone: null } as never;
}
function event(id: string, at: number, action: string, actor: object = { type: "member", uid: "u2" }) {
  return {
    id,
    at: ts(at),
    action,
    actor,
    target: { type: "appointment", id: "a1" },
    audience: "team",
    details: {},
  } as never;
}
function platform(id: string, at: number, action: string, actor: object = { type: "user", uid: "u3" }) {
  return {
    id,
    at: ts(at),
    action,
    actor,
    target: { type: "account", id: "u3" },
    business: null,
    businessType: null,
  } as never;
}
const OWNER = { uid: "me", owner: true };
const STAFF = { uid: "me", owner: false };
const sources = (s: { attention?: never[]; events?: never[]; platform?: never[] }) => ({
  attention: s.attention ?? [],
  events: s.events ?? [],
  platform: s.platform ?? [],
});

describe("activityItems", () => {
  it("lists clients waiting, changes in the business and the platform's news, newest first", () => {
    const items = activityItems(
      sources({
        attention: [conversation("c1", NOW - 3 * H)],
        events: [event("n1", NOW - H, "appointment.create"), event("n2", NOW - 5 * H, "member.add")],
        platform: [platform("p1", NOW - 2 * H, "account.request")],
      }),
      null,
      NOW,
      OWNER,
    );
    expect(items.map((i) => i.id)).toEqual(["event:n1", "platform:p1", "attention:c1", "event:n2"]);
    expect(items[2]).toMatchObject({ kind: "attention", href: "/inbox/c1", name: "Lina" });
    expect(items[0]).toMatchObject({ kind: "event", action: "appointment.create", href: "/agenda", mine: false });
    expect(items[1]).toMatchObject({ kind: "platform", href: "/operator" });
  });

  it("keeps bookings made in the dashboard, by anyone", () => {
    const items = activityItems(
      sources({ events: [event("n1", NOW, "appointment.create", { type: "member", uid: "u2" })] }),
      null,
      NOW,
      STAFF,
    );
    expect(items).toHaveLength(1);
  });

  it("marks what the person did themselves", () => {
    const items = activityItems(
      sources({
        events: [event("n1", NOW, "appointment.create", { type: "member", uid: "me" })],
        platform: [platform("p1", NOW, "account.approved", { type: "operator", uid: "me" })],
      }),
      null,
      NOW,
      OWNER,
    );
    expect(items.map((i) => i.mine)).toEqual([true, true]);
  });

  it("sends staff home instead of to the owner's pages", () => {
    const one = (viewer: typeof OWNER) =>
      activityItems(sources({ events: [event("n1", NOW, "member.add")] }), null, NOW, viewer)[0]?.href;
    expect(one(OWNER)).toBe("/team");
    expect(one(STAFF)).toBe("/home");
  });

  it("gives a waitlist sign-up no page", () => {
    const [item] = activityItems(sources({ platform: [platform("p1", NOW, "waitlist.signup")] }), null, NOW, OWNER);
    expect(item?.href).toBeNull();
  });

  it("keeps the newest when there are too many", () => {
    const events = Array.from({ length: MAX_ITEMS + 5 }, (_, i) =>
      event(`n${String(i)}`, NOW - i * 60_000, "appointment.create"),
    );
    const items = activityItems(sources({ events }), null, NOW, OWNER);
    expect(items).toHaveLength(MAX_ITEMS);
    expect(items[0]?.id).toBe("event:n0");
  });

  it("puts the billing reminder first", () => {
    const items = activityItems(
      sources({ attention: [conversation("c1", NOW)] }),
      { kind: "pastDue", date: NOW + 48 * H },
      NOW,
      OWNER,
    );
    expect(items[0]).toMatchObject({
      kind: "billing",
      href: "/billing",
      id: `billing:pastDue:${String(NOW + 48 * H)}`,
    });
  });
});

describe("eventHref", () => {
  it("opens the page that deals with the change", () => {
    expect(eventHref("appointment.cancelled", false)).toBe("/agenda");
    expect(eventHref("payment.refunded", true)).toBe("/agenda");
    expect(eventHref("service.update", true)).toBe("/services");
    expect(eventHref("exception.create", true)).toBe("/hours");
    expect(eventHref("business.setSettings", true)).toBe("/reminders");
    expect(eventHref("business.update", true)).toBe("/business");
    expect(eventHref("invoice.paid", true)).toBe("/billing");
    expect(eventHref("support.open", true)).toBe("/home");
  });
});

describe("what is unread", () => {
  const items = activityItems(
    sources({
      attention: [conversation("c1", NOW - H)],
      events: [
        event("n1", NOW - 2 * H, "appointment.create"),
        event("n2", NOW - 30 * 60_000, "service.create", { type: "member", uid: "me" }),
      ],
    }),
    { kind: "suspended" },
    NOW,
    OWNER,
  );

  it("is everything the first time, except what the person did", () => {
    expect(items.filter((i) => isUnread(i, NOTHING_SEEN)).map((i) => i.id)).toEqual([
      "billing:suspended:",
      "attention:c1",
      "event:n1",
    ]);
  });

  it("is only what came after the list was opened, and a new billing reminder", () => {
    const seen = seenNow(items, NOW - 90 * 60_000);
    expect(items.filter((i) => isUnread(i, seen)).map((i) => i.id)).toEqual(["attention:c1"]);
    const later = activityItems(sources({}), { kind: "pastDue", date: NOW }, NOW, OWNER);
    expect(isUnread(later[0] as never, seen)).toBe(true);
  });
});

describe("what was seen, on this device", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("is kept per business, and for the platform", () => {
    writeSeen("b1", { at: 42, billing: "billing:suspended:" });
    expect(readSeen("b1")).toEqual({ at: 42, billing: "billing:suspended:" });
    expect(readSeen("b2")).toEqual(NOTHING_SEEN);
    expect(readSeen("platform")).toEqual(NOTHING_SEEN);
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
