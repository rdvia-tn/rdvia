import type { OutboundContent } from "@rdvia/shared";

/** A message to send on a channel. The caller has already checked `canSend` (24-hour window) in the domain. */
export interface SendRequest {
  /** Sending identity on the channel: for WhatsApp, the business phone number id. */
  from: string;
  /** Recipient phone number in E.164. */
  to: string;
  content: OutboundContent;
}

export type SendResult =
  | { ok: true; providerMessageId: string }
  | {
      ok: false;
      /** Worth retrying later (rate limit, provider outage, network). */
      retryable: boolean;
      /** The provider says the customer service window is closed: only templates can be sent. */
      windowClosed: boolean;
      /** Provider error code as a string (no message bodies or phone numbers). */
      code: string;
      title: string;
    };

/**
 * Transport for one messaging channel. Adapters translate to the provider's API and nothing else: they do not
 * decide what may be sent (see `canSend` in @rdvia/shared) and never log message bodies or phone numbers.
 */
export interface ChannelProvider {
  readonly channel: "whatsapp";
  send(request: SendRequest): Promise<SendResult>;
  /** Mark an inbound message as read (blue ticks). Best effort. */
  markRead(from: string, providerMessageId: string): Promise<boolean>;
  /** Reject a ringing call or end an ongoing one (WhatsApp Calling API). True when the provider accepted. */
  callAction(from: string, providerCallId: string, action: "reject" | "terminate"): Promise<boolean>;
}
