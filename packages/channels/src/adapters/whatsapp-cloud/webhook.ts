import { isE164, OUTBOUND_STATUSES, type InboundMessageEvent, type OutboundStatus } from "@rdvia/shared";
import { z } from "zod";

/**
 * Parser for WhatsApp Cloud API webhook payloads (`object: "whatsapp_business_account"`, changes with
 * `field: "messages"` or `field: "calls"`). Only the fields Rdvia uses are read; unknown fields and change types are
 * ignored so a new Meta field never breaks the webhook. Field paths from
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages,
 * …/reference/messages/status and, for calls, the Call Connect and Call Terminate webhooks in
 * https://developers.facebook.com/docs/whatsapp/cloud-api/calling/user-initiated-calls.
 */

const message = z.looseObject({
  from: z.string().optional(),
  from_user_id: z.string().optional(),
  id: z.string().min(1),
  timestamp: z.string().regex(/^[0-9]+$/),
  type: z.string().min(1),
  text: z.looseObject({ body: z.string() }).optional(),
});

const contact = z.looseObject({
  wa_id: z.string().optional(),
  user_id: z.string().optional(),
  profile: z.looseObject({ name: z.string().optional() }).optional(),
});

const statusError = z.looseObject({
  code: z.union([z.number(), z.string()]).optional(),
  title: z.string().optional(),
});

const status = z.looseObject({
  id: z.string().min(1),
  status: z.string(),
  timestamp: z.string().regex(/^[0-9]+$/),
  errors: z.array(statusError).optional(),
});

const value = z.looseObject({
  messaging_product: z.literal("whatsapp"),
  metadata: z.looseObject({ phone_number_id: z.string().min(1), display_phone_number: z.string().optional() }),
  contacts: z.array(contact).optional(),
  messages: z.array(message).optional(),
  statuses: z.array(status).optional(),
});

const call = z.looseObject({
  id: z.string().min(1),
  event: z.string(),
  from: z.string().optional(),
  from_user_id: z.string().optional(),
  timestamp: z.string().regex(/^[0-9]+$/),
  direction: z.string().optional(),
  session: z.looseObject({ sdp_type: z.string(), sdp: z.string().min(1) }).optional(),
  status: z.union([z.string(), z.array(z.string())]).optional(),
  duration: z.union([z.number(), z.string()]).optional(),
});

const callsValue = z.looseObject({
  messaging_product: z.literal("whatsapp"),
  metadata: z.looseObject({ phone_number_id: z.string().min(1) }),
  contacts: z.array(contact).optional(),
  calls: z.array(call).optional(),
});

const payload = z.looseObject({
  object: z.literal("whatsapp_business_account"),
  entry: z.array(z.looseObject({ changes: z.array(z.looseObject({ field: z.string(), value: z.unknown() })) })),
});

export interface StatusEvent {
  providerMessageId: string;
  status: OutboundStatus;
  at: number;
  error: { code: string; title: string } | null;
}

/**
 * A call webhook for a call placed by a WhatsApp user to the business. Business-initiated call events are not
 * parsed (Rdvia does not place calls yet, ADR-0011). Provider ids and the caller's number are never logged.
 */
export type CallEvent =
  | {
      event: "connect";
      providerCallId: string;
      at: number;
      fromPhone: string | null;
      fromUserId: string | null;
      profileName: string | null;
      /** SDP offer (RFC 8866) to answer with pre_accept / accept. */
      sdpOffer: string;
    }
  | {
      event: "terminate";
      providerCallId: string;
      at: number;
      /** Meta's final status, upper-cased (e.g. `COMPLETED`, `FAILED`), or null when absent. */
      status: string | null;
      durationSec: number | null;
    };

/** Events for one business phone number. A POST can carry several numbers and up to 1000 updates. */
export interface NumberEvents {
  phoneNumberId: string;
  messages: InboundMessageEvent[];
  statuses: StatusEvent[];
  calls: CallEvent[];
}

export type ParseResult = { ok: true; numbers: NumberEvents[] } | { ok: false; reason: string };

/** `wa_id` / `from` are digits with the country code and no `+`. */
export function toE164(waId: string | undefined): string | null {
  if (!waId) return null;
  const e164 = `+${waId.replace(/^\+/, "")}`;
  return isE164(e164) ? e164 : null;
}

const KNOWN_STATUSES = new Set<string>(OUTBOUND_STATUSES);

/** Parse a verified webhook body. Malformed entries inside an otherwise valid payload are skipped. */
export function parseWebhook(body: unknown): ParseResult {
  const root = payload.safeParse(body);
  if (!root.success) return { ok: false, reason: "not a whatsapp_business_account payload" };

  const byNumber = new Map<string, NumberEvents>();
  const eventsFor = (id: string): NumberEvents => {
    const events = byNumber.get(id) ?? { phoneNumberId: id, messages: [], statuses: [], calls: [] };
    byNumber.set(id, events);
    return events;
  };
  for (const entry of root.data.entry) {
    for (const change of entry.changes) {
      if (change.field === "calls") {
        const parsedCalls = callsValue.safeParse(change.value);
        if (parsedCalls.success) parseCalls(parsedCalls.data, eventsFor(parsedCalls.data.metadata.phone_number_id));
        continue;
      }
      if (change.field !== "messages") continue;
      const parsed = value.safeParse(change.value);
      if (!parsed.success) continue;
      const v = parsed.data;
      const events = eventsFor(v.metadata.phone_number_id);

      for (const m of v.messages ?? []) {
        const sender = v.contacts?.find(
          (c) =>
            (m.from !== undefined && c.wa_id === m.from) ||
            (m.from_user_id !== undefined && c.user_id === m.from_user_id),
        );
        events.messages.push({
          providerMessageId: m.id,
          fromPhone: toE164(m.from ?? sender?.wa_id),
          fromUserId: m.from_user_id ?? sender?.user_id ?? null,
          profileName: sender?.profile?.name?.slice(0, 80) ?? null,
          sentAt: Number(m.timestamp) * 1000,
          type: m.type,
          text: m.type === "text" ? (m.text?.body ?? null) : null,
        });
      }
      for (const s of v.statuses ?? []) {
        // "played" (voice) and future statuses are not tracked.
        if (!KNOWN_STATUSES.has(s.status) || s.status === "pending") continue;
        const err = s.errors?.[0];
        events.statuses.push({
          providerMessageId: s.id,
          status: s.status as OutboundStatus,
          at: Number(s.timestamp) * 1000,
          error: err ? { code: String(err.code ?? "unknown"), title: (err.title ?? "").slice(0, 200) } : null,
        });
      }
    }
  }
  return { ok: true, numbers: [...byNumber.values()] };
}

function parseCalls(v: z.infer<typeof callsValue>, events: NumberEvents): void {
  for (const c of v.calls ?? []) {
    // Business-initiated calls are not handled; connect events of user-initiated calls carry no direction.
    if (c.direction !== undefined && c.direction !== "USER_INITIATED") continue;
    const at = Number(c.timestamp) * 1000;
    if (c.event === "connect") {
      if (c.session?.sdp_type !== "offer") continue;
      // The contact is the WhatsApp user; `from` is the caller on user-initiated calls.
      const caller = v.contacts?.find(
        (k) =>
          (c.from !== undefined && k.wa_id === c.from) ||
          (c.from_user_id !== undefined && k.user_id === c.from_user_id),
      );
      events.calls.push({
        event: "connect",
        providerCallId: c.id,
        at,
        fromPhone: toE164(c.from ?? caller?.wa_id),
        fromUserId: c.from_user_id ?? caller?.user_id ?? null,
        profileName: caller?.profile?.name?.slice(0, 80) ?? null,
        sdpOffer: c.session.sdp,
      });
    } else if (c.event === "terminate") {
      const status = Array.isArray(c.status) ? c.status[0] : c.status;
      const duration = c.duration === undefined ? NaN : Number(c.duration);
      events.calls.push({
        event: "terminate",
        providerCallId: c.id,
        at,
        status: status ? status.toUpperCase() : null,
        durationSec: Number.isFinite(duration) && duration >= 0 ? Math.round(duration) : null,
      });
    }
  }
}
