import type {
  AppointmentRecord,
  BusinessNotificationAction,
  ConversationRecord,
  NotificationRecord,
  OperatorNotificationRecord,
} from "@rdvia/shared";
import type { Timestamp } from "firebase/firestore";
import type { Banner } from "../billing/logic";
import type { Doc } from "../lib/live";

type Conversation = Doc<ConversationRecord<Timestamp>>;
type BusinessNotification = Doc<NotificationRecord<Timestamp>>;
type OperatorNotification = Doc<OperatorNotificationRecord<Timestamp>>;

/** How far back new bookings are shown on the home page. */
export const RECENT_MS = 24 * 3_600_000;
/** The most the bell lists, all sources together. */
export const MAX_ITEMS = 60;

/**
 * One notification: something that happened and the page that deals with it (`href`, or null when no page of the
 * dashboard does). `mine`: the person did it themselves: it is listed, but never counted as new.
 */
export type ActivityItem =
  | { kind: "attention"; id: string; at: number; href: string; name: string | null; mine: false }
  | {
      kind: "event";
      id: string;
      at: number;
      href: string;
      mine: boolean;
      action: BusinessNotificationAction;
      actor: NotificationRecord<unknown>["actor"];
      target: NotificationRecord<unknown>["target"];
      details: NotificationRecord<unknown>["details"];
    }
  | {
      kind: "platform";
      id: string;
      at: number;
      href: string | null;
      mine: boolean;
      action: OperatorNotificationRecord<unknown>["action"];
      actor: OperatorNotificationRecord<unknown>["actor"];
      business: OperatorNotificationRecord<unknown>["business"];
      businessType: OperatorNotificationRecord<unknown>["businessType"];
    }
  | { kind: "billing"; id: string; at: number; href: string; banner: NonNullable<Banner>; mine: false };

/** What the person has already seen: everything up to `at`, and the billing reminder with this id. */
export interface Seen {
  at: number;
  billing: string | null;
}

export const NOTHING_SEEN: Seen = { at: 0, billing: null };

/** A booking the assistant made (WhatsApp or a call), not one a member typed in themselves. */
export function byAssistant(a: Pick<AppointmentRecord<unknown>, "createdBy">): boolean {
  return a.createdBy.type === "ai" || a.createdBy.type === "client";
}

interface Millis {
  toMillis(): number;
}

/**
 * Today's figures for the home page: the appointments that still count (not cancelled), those still to come (not over,
 * not done, not a no-show) and the next one: the first that has not started, else the one in progress.
 */
export function todaySummary<A extends Pick<AppointmentRecord<Millis>, "status" | "startAt" | "endAt">>(
  appointments: readonly A[],
  now: number,
): { todays: A[]; upcoming: A[]; next: A | undefined } {
  const todays = appointments.filter((a) => a.status !== "cancelled");
  const upcoming = todays.filter((a) => a.endAt.toMillis() > now && a.status !== "completed" && a.status !== "no_show");
  const next = upcoming.find((a) => a.startAt.toMillis() >= now) ?? upcoming[0];
  return { todays, upcoming, next };
}

/** Owner-only pages: staff who follow a link there land on the home page instead. */
const OWNER_PAGES: readonly [prefix: string, href: string][] = [
  ["member.", "/team"],
  ["invitation.", "/team"],
  ["business.transferOwnership", "/team"],
  ["business.setSettings", "/reminders"],
  ["business.setOpeningHours", "/hours"],
  ["business.completeOnboarding", "/home"],
  ["business.", "/business"],
  ["service.", "/services"],
  ["staff.", "/staff"],
  ["exception.", "/hours"],
  ["invoice.", "/billing"],
  ["billing.", "/billing"],
  ["support.", "/home"],
];

/** The page that deals with a change in the business. */
export function eventHref(action: BusinessNotificationAction, owner: boolean): string {
  if (action.startsWith("appointment.") || action.startsWith("payment.") || action.startsWith("client.")) {
    return "/agenda";
  }
  const page = OWNER_PAGES.find(([prefix]) => action.startsWith(prefix))?.[1] ?? "/home";
  return owner ? page : "/home";
}

/** Who is looking, to tell their own actions apart and send them to the pages they can open. */
export interface Viewer {
  uid: string | null;
  owner: boolean;
}

/**
 * Notifications, newest first: the billing reminder (owners) on top, then clients waiting for a reply, what changed
 * in the business (bookings, the team, settings, billing) and, for super admins, what happened on the platform.
 */
export function activityItems(
  sources: {
    attention: readonly Conversation[];
    events: readonly BusinessNotification[];
    platform: readonly OperatorNotification[];
  },
  banner: Banner,
  now: number,
  viewer: Viewer,
): ActivityItem[] {
  const items: ActivityItem[] = [
    ...sources.attention.map((c): ActivityItem => ({
      kind: "attention",
      id: `attention:${c.id}`,
      at: c.lastMessageAt.toMillis(),
      href: `/inbox/${c.id}`,
      name: c.profileName ?? c.clientPhone,
      mine: false,
    })),
    ...sources.events.map((n): ActivityItem => ({
      kind: "event",
      id: `event:${n.id}`,
      at: n.at.toMillis(),
      href: eventHref(n.action, viewer.owner),
      mine: "uid" in n.actor && n.actor.uid === viewer.uid,
      action: n.action,
      actor: n.actor,
      target: n.target,
      details: n.details,
    })),
    ...sources.platform.map((n): ActivityItem => ({
      kind: "platform",
      id: `platform:${n.id}`,
      at: n.at.toMillis(),
      href: n.action === "waitlist.signup" ? null : "/operator",
      mine: "uid" in n.actor && n.actor.uid === viewer.uid,
      action: n.action,
      actor: n.actor,
      business: n.business,
      businessType: n.businessType,
    })),
  ];
  items.sort((x, y) => y.at - x.at);
  items.splice(MAX_ITEMS);
  if (banner) {
    const date = banner.kind === "suspended" ? "" : String(banner.date);
    items.unshift({
      kind: "billing",
      id: `billing:${banner.kind}:${date}`,
      at: now,
      href: "/billing",
      banner,
      mine: false,
    });
  }
  return items;
}

/** Whether a notification arrived after the person last opened the list. What they did themselves is never new. */
export function isUnread(item: ActivityItem, seen: Seen): boolean {
  if (item.kind === "billing") return item.id !== seen.billing;
  return !item.mine && item.at > seen.at;
}

/** Everything in `items` marked as seen, from `now` on. */
export function seenNow(items: readonly ActivityItem[], now: number): Seen {
  return { at: now, billing: items.find((i) => i.kind === "billing")?.id ?? null };
}

const storageKey = (scope: string) => `rdvia.notifications.${scope}`;

/** What was seen in this business (or, outside one, on the platform) on this device. */
export function readSeen(scope: string): Seen {
  try {
    const raw = window.localStorage.getItem(storageKey(scope));
    const value: unknown = raw ? JSON.parse(raw) : null;
    if (value && typeof value === "object" && "at" in value && typeof value.at === "number") {
      const billing = "billing" in value && typeof value.billing === "string" ? value.billing : null;
      return { at: value.at, billing };
    }
  } catch {
    // Blocked storage or a broken value: start again.
  }
  return NOTHING_SEEN;
}

export function writeSeen(scope: string, seen: Seen): void {
  try {
    window.localStorage.setItem(storageKey(scope), JSON.stringify(seen));
  } catch {
    // Blocked storage: the list is marked read for this visit only.
  }
}

/** A name inside a sentence, isolated (FSI … PDI) so an Arabic name keeps its place in a French or English line. */
export const isolate = (text: string): string => `\u2068${text}\u2069`;

/** "5 min ago", "2 hours ago", "yesterday", in the page's language. */
export function timeAgo(at: number, now: number, locale: string): string {
  const format = new Intl.RelativeTimeFormat(locale, { numeric: "auto", style: "short" });
  const minutes = Math.round((at - now) / 60_000);
  if (Math.abs(minutes) < 60) return format.format(minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return format.format(hours, "hour");
  return format.format(Math.round(hours / 24), "day");
}
