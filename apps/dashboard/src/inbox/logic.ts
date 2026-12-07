import { serviceWindow, type CallRecord, type ConversationRecord, type MessageRecord } from "@rdvia/shared";
import type { Timestamp } from "firebase/firestore";
import type { Doc } from "../lib/live";

export type Conversation = Doc<ConversationRecord<Timestamp>>;
export type Message = Doc<MessageRecord<Timestamp>>;
export type Call = Doc<CallRecord<Timestamp>>;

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

/** Call length as m:ss (h:mm:ss from one hour), digits only so it reads the same in every language. */
export function formatDuration(totalSec: number): string {
  const s = Math.max(0, Math.round(totalSec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h > 0 ? `${String(h)}:${String(m).padStart(2, "0")}:${sec}` : `${String(m)}:${sec}`;
}
