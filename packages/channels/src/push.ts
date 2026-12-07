import type { PushData } from "@rdvia/shared";

/** One push to one device, already written in the device's language. */
export interface PushMessage {
  token: string;
  title: string;
  body: string;
  data: PushData;
  /** Android channel the app created; without it Android may not show the push. */
  channelId: string;
}

/** Outcome of one message, in the order sent. */
export type PushTicket =
  | { ok: true; ticketId: string }
  | {
      ok: false;
      /** The device no longer accepts pushes: forget its token. */
      deviceGone: boolean;
      /** Provider error code (no token or text). */
      code: string;
    };

export type PushSendResult =
  | { ok: true; tickets: PushTicket[] }
  | {
      ok: false;
      /** Worth retrying later (rate limit, provider outage, network). */
      retryable: boolean;
      code: string;
    };

/** Final word from the provider on one ticket. Missing ids have no receipt yet. */
export type PushReceipt = { ok: true } | { ok: false; deviceGone: boolean; code: string };

export type PushReceiptsResult =
  { ok: true; receipts: Map<string, PushReceipt> } | { ok: false; retryable: boolean; code: string };

/**
 * Transport for push notifications to the owner app (ADR-0012). Adapters translate to the provider's API only:
 * who gets what is decided by the functions, and adapters never log tokens or texts.
 */
export interface PushProvider {
  /** At most `maxBatch` messages per call. */
  readonly maxBatch: number;
  send(messages: PushMessage[]): Promise<PushSendResult>;
  receipts(ticketIds: string[]): Promise<PushReceiptsResult>;
}
