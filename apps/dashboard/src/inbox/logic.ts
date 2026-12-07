import { serviceWindow, type ConversationRecord, type MessageRecord } from "@rdvia/shared";
import type { Timestamp } from "firebase/firestore";
import type { Doc } from "../lib/live";

export type Conversation = Doc<ConversationRecord<Timestamp>>;
export type Message = Doc<MessageRecord<Timestamp>>;

/** Name to show for a conversation: name on file is not loaded here, so the WhatsApp profile name or the number. */
export function conversationTitle(c: Pick<ConversationRecord<unknown>, "profileName" | "clientPhone">): string | null {
  return c.profileName ?? c.clientPhone ?? null;
}

export type ReplyState = { kind: "open"; closesAt: number } | { kind: "closed" } | { kind: "noRecipient" };

/**
 * Whether a member can send a free-text reply now. Mirrors the server check (`canSend` + `serviceWindow` in
 * @rdvia/shared): the server decides, this only explains it before sending.
 */
export function replyState(
  c: Pick<ConversationRecord<Timestamp>, "clientPhone" | "lastInboundAt">,
  now: number,
): ReplyState {
  if (!c.clientPhone) return { kind: "noRecipient" };
  const window = serviceWindow(c.lastInboundAt?.toMillis() ?? null, now);
  return window.open && window.closesAt !== null ? { kind: "open", closesAt: window.closesAt } : { kind: "closed" };
}
