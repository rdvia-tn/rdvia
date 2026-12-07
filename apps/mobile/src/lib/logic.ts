import {
  APPOINTMENT_TRANSITIONS,
  serviceWindow,
  type AppointmentStatus,
  type ConversationRecord,
  type LocalizedText,
  type PushData,
  type Role,
} from "@rdvia/shared";
import type { Timestamp } from "firebase/firestore";

/** Roles from the `r` custom claim: businessId → role. A cache of the members docs, set by the functions. */
export function rolesFromClaims(claims: Record<string, unknown>): Record<string, Role> {
  const raw = claims.r;
  if (typeof raw !== "object" || raw === null) return {};
  const roles: Record<string, Role> = {};
  for (const [businessId, role] of Object.entries(raw as Record<string, unknown>)) {
    if (role === "owner" || role === "staff") roles[businessId] = role;
  }
  return roles;
}

/** The business to show: the last one used if the user still has a role in it, else the first (sorted). */
export function pickBusiness(roles: Readonly<Record<string, Role>>, saved: string | null): string | null {
  if (saved && saved in roles) return saved;
  return Object.keys(roles).sort()[0] ?? null;
}

/** Text in the wanted language, else the first language that has one. */
export function localized(text: LocalizedText, language: keyof LocalizedText): string {
  return text[language] ?? text.fr ?? text.en ?? text.ar ?? "";
}

/** Name to show for a conversation: the WhatsApp profile name or the number. */
export function conversationTitle(c: Pick<ConversationRecord<unknown>, "profileName" | "clientPhone">): string | null {
  return c.profileName ?? c.clientPhone ?? null;
}

export type ReplyState = { kind: "open"; closesAt: number } | { kind: "closed" } | { kind: "noRecipient" };

/** Whether a member can send a free-text reply now. The server decides; this only explains it before sending. */
export function replyState(
  c: Pick<ConversationRecord<Timestamp>, "clientPhone" | "lastInboundAt">,
  now: number,
): ReplyState {
  if (!c.clientPhone) return { kind: "noRecipient" };
  const window = serviceWindow(c.lastInboundAt?.toMillis() ?? null, now);
  return window.open && window.closesAt !== null ? { kind: "open", closesAt: window.closesAt } : { kind: "closed" };
}

export type ChosenStatus = Exclude<AppointmentStatus, "pending_deposit">;

/** Status changes a member can make from the current status (pending_deposit is set by the deposit flow only). */
export function nextStatuses(status: AppointmentStatus): ChosenStatus[] {
  return APPOINTMENT_TRANSITIONS[status].filter((s): s is ChosenStatus => s !== "pending_deposit");
}

/** Where a tapped push opens, from its data (ADR-0012). Null for anything that is not a Rdvia push. */
export interface PushTarget {
  businessId: string;
  path: `/conversation/${string}` | `/appointment/${string}`;
}

const ID = /^[A-Za-z0-9_-]{1,128}$/;

export function pushTarget(data: unknown): PushTarget | null {
  if (typeof data !== "object" || data === null) return null;
  const d = data as Partial<Record<keyof PushData | "conversationId" | "appointmentId", unknown>>;
  if (typeof d.businessId !== "string" || !ID.test(d.businessId)) return null;
  if (d.kind === "attention" && typeof d.conversationId === "string" && ID.test(d.conversationId)) {
    return { businessId: d.businessId, path: `/conversation/${d.conversationId}` };
  }
  if (d.kind === "booking" && typeof d.appointmentId === "string" && ID.test(d.appointmentId)) {
    return { businessId: d.businessId, path: `/appointment/${d.appointmentId}` };
  }
  return null;
}
