/**
 * Push notifications to owners and staff (ADR-0012): what triggers a push, the device registry and the texts.
 * Push text travels through Expo, Apple and Google, so it never carries a client name, phone number or message text.
 */
import { z } from "zod";
import { LANGUAGES, type Language } from "./constants.js";
import type { HandoffReason } from "./messaging.js";

/** What a push is about. The app opens the matching screen when it is tapped. */
export const PUSH_KINDS = ["attention", "booking"] as const;
export type PushKind = (typeof PUSH_KINDS)[number];

export const PUSH_PLATFORMS = ["ios", "android"] as const;
export type PushPlatform = (typeof PUSH_PLATFORMS)[number];

/**
 * Expo push token. Expo documents tokens by example only (`ExponentPushToken[…]`), so the check is loose: the prefix,
 * brackets and a bounded body.
 */
export const pushTokenSchema = z
  .string()
  .trim()
  .max(200)
  .regex(/^Expo(nent)?PushToken\[[A-Za-z0-9_-]{1,160}\]$/, "invalid push token");

/** Notification preferences of one member in one business. Missing means both on. */
export const notificationPrefsSchema = z.object({ attention: z.boolean(), bookings: z.boolean() }).strict();
export type NotificationPrefs = z.infer<typeof notificationPrefsSchema>;
export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = { attention: true, bookings: true };

export function effectivePrefs(prefs: Partial<NotificationPrefs> | null | undefined): NotificationPrefs {
  return { ...DEFAULT_NOTIFICATION_PREFS, ...(prefs ?? {}) };
}

export function wantsPush(prefs: Partial<NotificationPrefs> | null | undefined, kind: PushKind): boolean {
  const p = effectivePrefs(prefs);
  return kind === "attention" ? p.attention : p.bookings;
}

/** Expo accepts at most 100 messages per send request and 1,000 ids per receipts request. */
export const PUSH_SEND_BATCH = 100;
export const PUSH_RECEIPT_BATCH = 1000;
/** Expo recommends checking receipts about 15 minutes after sending; they are cleared after 24 hours. */
export const PUSH_RECEIPT_DELAY_MS = 15 * 60 * 1000;
export const PUSH_TICKET_TTL_MS = 24 * 60 * 60 * 1000;
/** Push events are kept a week for idempotency, then deleted (TTL). */
export const PUSH_EVENT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Android notification channel created by the app; pushes name it so they are shown. */
export const PUSH_CHANNEL_ID = "default";

/** Data attached to a push: ids only, used to open the right screen. */
export type PushData =
  | { kind: "attention"; businessId: string; conversationId: string }
  | { kind: "booking"; businessId: string; appointmentId: string };

/** What a push event is about, as stored. Put into words per device language when sent. */
export type PushContent =
  { kind: "attention"; reason: HandoffReason | null } | { kind: "booking"; startAt: number; serviceId: string };

/** The words of a push, before translation: booking day, time and service are already formatted. */
export type PushTextInput =
  { kind: "attention"; reason: HandoffReason | null } | { kind: "booking"; day: string; time: string; service: string };

const ATTENTION_TITLE: Readonly<Record<Language, string>> = {
  en: "A conversation needs you",
  fr: "Une conversation vous attend",
  ar: "محادثة تحتاجك",
};

const ATTENTION_REASON: Readonly<Record<Language, Partial<Record<HandoffReason, string>> & { default: string }>> = {
  en: {
    default: "Open the inbox to answer.",
    client_request: "A client asked to talk to the team.",
    complaint: "A client has a complaint.",
    missed_call: "Missed call: call the client back.",
    payment_link_not_sent: "Send the deposit link to the client.",
    error: "A message could not be sent.",
  },
  fr: {
    default: "Ouvrez la boîte de réception pour répondre.",
    client_request: "Un client demande à parler à l'équipe.",
    complaint: "Un client a une réclamation.",
    missed_call: "Appel manqué : rappelez le client.",
    payment_link_not_sent: "Envoyez le lien d'acompte au client.",
    error: "Un message n'a pas pu être envoyé.",
  },
  ar: {
    default: "افتح صندوق الرسائل للرد.",
    client_request: "حريف يطلب التحدث مع الفريق.",
    complaint: "حريف لديه شكوى.",
    missed_call: "مكالمة فائتة: اتصل بالحريف.",
    payment_link_not_sent: "أرسل رابط العربون إلى الحريف.",
    error: "تعذر إرسال رسالة.",
  },
};

const BOOKING_TITLE: Readonly<Record<Language, string>> = {
  en: "New booking by the assistant",
  fr: "Nouveau rendez-vous pris par l'assistant",
  ar: "موعد جديد سجله المساعد",
};

const BOOKING_BODY: Readonly<Record<Language, (c: { day: string; time: string; service: string }) => string>> = {
  en: (c) => `${c.service}, ${c.day} at ${c.time}`,
  fr: (c) => `${c.service}, ${c.day} à ${c.time}`,
  ar: (c) => `${c.service}، ${c.day} على الساعة ${c.time}`,
};

/** Title and body of a push in the device's language. */
export function pushText(language: Language, content: PushTextInput): { title: string; body: string } {
  if (content.kind === "attention") {
    const reasons = ATTENTION_REASON[language];
    return {
      title: ATTENTION_TITLE[language],
      body: (content.reason ? reasons[content.reason] : undefined) ?? reasons.default,
    };
  }
  return { title: BOOKING_TITLE[language], body: BOOKING_BODY[language](content) };
}

export const pushLanguageSchema = z.enum(LANGUAGES);
