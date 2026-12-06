import { isE164, OUTBOUND_STATUSES, type InboundMessageEvent, type OutboundStatus } from "@rdvia/shared";
import { z } from "zod";

/**
 * Parser for WhatsApp Cloud API webhook payloads (`object: "whatsapp_business_account"`, changes with
 * `field: "messages"`). Only the fields Rdvia uses are read; unknown fields and change types are ignored so a new
 * Meta field never breaks the webhook. Field paths from
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages and
 * …/reference/messages/status.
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

/** Events for one business phone number. A POST can carry several numbers and up to 1000 updates. */
export interface NumberEvents {
  phoneNumberId: string;
  messages: InboundMessageEvent[];
  statuses: StatusEvent[];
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
  for (const entry of root.data.entry) {
    for (const change of entry.changes) {
      if (change.field !== "messages") continue;
      const parsed = value.safeParse(change.value);
      if (!parsed.success) continue;
      const v = parsed.data;
      const id = v.metadata.phone_number_id;
      const events = byNumber.get(id) ?? { phoneNumberId: id, messages: [], statuses: [] };
      byNumber.set(id, events);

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
