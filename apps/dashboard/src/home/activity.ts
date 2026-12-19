import type { AppointmentRecord, ConversationRecord } from "@rdvia/shared";
import type { Timestamp } from "firebase/firestore";
import type { Banner } from "../billing/logic";
import type { Doc } from "../lib/live";

type Conversation = Doc<ConversationRecord<Timestamp>>;
type Appointment = Doc<AppointmentRecord<Timestamp>>;

/** How far back new bookings are shown, in the notifications and on the home page. */
export const RECENT_MS = 24 * 3_600_000;

/** One notification: something that happened and the page that deals with it. */
export type ActivityItem =
  | { kind: "attention"; id: string; at: number; href: string; name: string | null }
  | {
      kind: "booking";
      id: string;
      at: number;
      href: string;
      name: string | null;
      serviceId: string;
      startAt: number;
      status: Appointment["status"];
    }
  | { kind: "billing"; id: string; at: number; href: string; banner: NonNullable<Banner> };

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

/** Notifications, newest first: the billing reminder (owners), clients waiting for a reply, new bookings. */
export function activityItems(
  attention: readonly Conversation[],
  bookings: readonly Appointment[],
  banner: Banner,
  now: number,
): ActivityItem[] {
  const items: ActivityItem[] = [
    ...attention.map((c): ActivityItem => ({
      kind: "attention",
      id: `attention:${c.id}`,
      at: c.lastMessageAt.toMillis(),
      href: `/inbox/${c.id}`,
      name: c.profileName ?? c.clientPhone,
    })),
    ...bookings
      .filter((a) => byAssistant(a) && a.status !== "cancelled")
      .map((a): ActivityItem => ({
        kind: "booking",
        id: `booking:${a.id}`,
        at: a.createdAt.toMillis(),
        href: "/agenda",
        name: a.clientName,
        serviceId: a.serviceId,
        startAt: a.startAt.toMillis(),
        status: a.status,
      })),
  ];
  items.sort((x, y) => y.at - x.at);
  if (banner) {
    const date = banner.kind === "suspended" ? "" : String(banner.date);
    items.unshift({ kind: "billing", id: `billing:${banner.kind}:${date}`, at: now, href: "/billing", banner });
  }
  return items;
}

/** Whether a notification arrived after the person last opened the list. */
export function isUnread(item: ActivityItem, seen: Seen): boolean {
  return item.kind === "billing" ? item.id !== seen.billing : item.at > seen.at;
}

/** Everything in `items` marked as seen, from `now` on. */
export function seenNow(items: readonly ActivityItem[], now: number): Seen {
  return { at: now, billing: items.find((i) => i.kind === "billing")?.id ?? null };
}

const storageKey = (businessId: string) => `rdvia.notifications.${businessId}`;

/** What was seen in this business on this device (nothing when storage is blocked or holds something else). */
export function readSeen(businessId: string): Seen {
  try {
    const raw = window.localStorage.getItem(storageKey(businessId));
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

export function writeSeen(businessId: string, seen: Seen): void {
  try {
    window.localStorage.setItem(storageKey(businessId), JSON.stringify(seen));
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
