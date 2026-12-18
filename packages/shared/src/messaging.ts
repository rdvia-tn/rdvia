/**
 * Messaging domain: conversations with clients on WhatsApp, the 24-hour customer service window, handoff to a
 * human and message retention. Pure functions, no vendor SDK: the WhatsApp adapter (`@rdvia/channels`) only
 * transports what this module allows.
 */

/** Who answers a conversation: the AI receptionist, or a member of the team after a handoff. */
export const CONVERSATION_MODES = ["ai", "human"] as const;
export type ConversationMode = (typeof CONVERSATION_MODES)[number];

/** Why a conversation was handed to a human. Categories only: no free text about the client is stored. */
export const HANDOFF_REASONS = [
  "client_request",
  "agent_unsure",
  "complaint",
  "out_of_scope",
  "unsupported_message",
  "no_phone_number",
  /** During a call the deposit link could not be sent by message (window closed): the team sends it. */
  "payment_link_not_sent",
  /** A WhatsApp call nobody answered (calls off, worker busy or failing, caller hung up first): call back. */
  "missed_call",
  /** The subscription is suspended (unpaid past the grace period): the AI did not answer (ADR-0015). */
  "ai_paused",
  "error",
] as const;
export type HandoffReason = (typeof HANDOFF_REASONS)[number];

export const MESSAGE_DIRECTIONS = ["in", "out"] as const;
export type MessageDirection = (typeof MESSAGE_DIRECTIONS)[number];

/** Delivery states of an outbound message, in order. `failed` can follow any of them. */
export const OUTBOUND_STATUSES = ["pending", "sent", "delivered", "read", "failed"] as const;
export type OutboundStatus = (typeof OUTBOUND_STATUSES)[number];

/**
 * WhatsApp customer service window: 24 hours from the client's last message, reset by each new message. Inside
 * it any message may be sent; outside it only pre-approved templates
 * (https://developers.facebook.com/docs/whatsapp/cloud-api/guides/send-messages).
 */
export const CUSTOMER_SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;

/** WhatsApp text message body limit (https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/text-messages). */
export const MAX_TEXT_LENGTH = 4096;

/**
 * Messages and webhook events are deleted after this many days (Firestore TTL on `expireAt`). Keeps the
 * conversation history short-lived (data minimisation); appointments are not affected.
 */
export const MESSAGE_RETENTION_DAYS = 90;

/** Length of the last-message preview stored on a conversation for the inbox list. */
export const PREVIEW_LENGTH = 80;

export interface ServiceWindow {
  open: boolean;
  /** When the window closes (epoch ms), or null if the client never wrote. */
  closesAt: number | null;
}

/** State of the customer service window at `now`, from the client's last inbound message. */
export function serviceWindow(lastInboundAt: number | null, now: number): ServiceWindow {
  if (lastInboundAt === null) return { open: false, closesAt: null };
  const closesAt = lastInboundAt + CUSTOMER_SERVICE_WINDOW_MS;
  return { open: now < closesAt, closesAt };
}

/** Content of an outbound message as the domain sees it. */
export type OutboundContent =
  | { kind: "text"; text: string }
  | {
      kind: "template";
      /** Name of a template approved by Meta for the business's WhatsApp account. */
      name: string;
      /** Template language code as registered with Meta, e.g. `fr` or `ar`. */
      language: string;
      /** Positional body parameters ({{1}}, {{2}}, …). */
      params: string[];
    };

export type SendDecision = { ok: true } | { ok: false; reason: "window_closed" | "empty" | "too_long" };

/**
 * Whether `content` may be sent now. Free-form text needs an open window; templates can always be sent (Meta
 * checks the approval). The single place this rule lives: callers must check before calling an adapter.
 */
export function canSend(content: OutboundContent, window: ServiceWindow): SendDecision {
  if (content.kind === "template") return { ok: true };
  const text = content.text.trim();
  if (text.length === 0) return { ok: false, reason: "empty" };
  if (text.length > MAX_TEXT_LENGTH) return { ok: false, reason: "too_long" };
  return window.open ? { ok: true } : { ok: false, reason: "window_closed" };
}

/** Rank of a delivery status: webhooks can arrive out of order, so a status never moves backwards. */
export function statusRank(status: OutboundStatus): number {
  return status === "failed" ? 99 : OUTBOUND_STATUSES.indexOf(status);
}

/** Whether a status update should replace the stored status. */
export function shouldAdvanceStatus(current: OutboundStatus, next: OutboundStatus): boolean {
  return statusRank(next) > statusRank(current);
}

/** One-line preview for the inbox list (whitespace collapsed, truncated with an ellipsis). */
export function preview(text: string, max = PREVIEW_LENGTH): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`;
}

/** Expiry time for a message or webhook event created at `now`. */
export function retentionExpiry(now: number, days = MESSAGE_RETENTION_DAYS): number {
  return now + days * 24 * 60 * 60 * 1000;
}
