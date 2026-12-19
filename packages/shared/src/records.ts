import type { InvoicePaymentMethod, InvoiceStatus, PlanId } from "./billing.js";
import type { AppointmentStatus, BusinessType, Channel, Language, ReasonCategory, Role } from "./constants.js";
import type { ConversationMode, HandoffReason, MessageDirection, OutboundStatus } from "./messaging.js";
import type { PaymentProviderName, PaymentStatus } from "./payments.js";
import type { ReminderOffset, ReminderSkipReason, ReminderStatus } from "./reminders.js";
import type { CallEndReason, CallRejectReason, CallStatus } from "./voice.js";
import type { NotificationPrefs, PushContent, PushData, PushPlatform } from "./push.js";
import type {
  BusinessSettings,
  DepositRule,
  ExceptionInput,
  LocalizedText,
  ServiceInput,
  StaffInput,
  WeeklyHours,
} from "./schemas.js";

/**
 * Stored document shapes. `T` is the timestamp type: Firestore `Timestamp` in functions and the dashboard,
 * ISO strings in API responses. Shared code never imports Firebase.
 *
 * Paths (all tenant data lives under the business):
 *   businesses/{businessId}
 *   businesses/{businessId}/members/{uid}
 *   businesses/{businessId}/services/{serviceId}
 *   businesses/{businessId}/staff/{staffId}
 *   businesses/{businessId}/exceptions/{exceptionId}
 *   businesses/{businessId}/clients/{clientId}
 *   businesses/{businessId}/appointments/{appointmentId}
 *   businesses/{businessId}/slotLocks/{staffId}_{yyyyMMddHHmm}   (server only)
 *   businesses/{businessId}/auditLog/{entryId}                  (server only, owners read)
 *   businesses/{businessId}/conversations/{conversationId}
 *   businesses/{businessId}/conversations/{conversationId}/messages/{messageId}
 *   businesses/{businessId}/conversationKeys/{sha256(client key)} (server only: client → conversation)
 *   businesses/{businessId}/invitations/{invitationId}          (owners read)
 *   businesses/{businessId}/reminders/{appointmentId}_{offsetMin} (members read, server writes)
 *   businesses/{businessId}/payments/{paymentId}                (members read, server writes)
 *   businesses/{businessId}/calls/{sha256(whatsapp:callId)}     (members read, server writes)
 *   businesses/{businessId}/invoices/{invoiceId}                (owners read, server writes: subscription invoices)
 *   businesses/{businessId}/supportAccess/{uid}                 (server only: a Rdvia operator's open support access, ADR-0022)
 *   businesses/{businessId}/notifications/{auditEntryId}        (server writes; members read the team's, owners all: ADR-0024)
 *   whatsappNumbers/{phoneNumberId}                             (server only: WhatsApp number → business)
 *   webhookEvents/{sha256(provider event id)}                   (server only: idempotency + task payload)
 *   providerMessages/{sha256(wamid)}                            (server only: outbound wamid → message)
 *   deadLetters/{id}                                            (server only: tasks that exhausted retries)
 *   paymentRefs/{sha256(provider:providerPaymentId)}            (server only: gateway payment → business payment)
 *   paymentEvents/{sha256(provider:eventId)}                    (server only: gateway webhook idempotency + task payload)
 *   voiceCalls/{sha256(whatsapp:callId)}                        (server only: call → business, for the voice worker)
 *   voiceNonces/{sha256(signature v1)}                          (server only: voiceAgent replay protection, 10 min TTL)
 *   pushDevices/{sha256(expo push token)}                       (server only: device → signed-in user)
 *   pushEvents/{sha256(trigger event id)}                       (server only: push idempotency + task payload)
 *   pushTickets/{expo ticket id}                                (server only: receipts to check)
 *   rateLimits/{uid}_{bucket}_{windowStartSec}                  (server only: api rate-limit counters)
 *   platformAdmins/{uid}                                        (server only: Rdvia operators, ADR-0015)
 *   accountRequests/{uid}                                       (server writes, the user reads their own: approval, ADR-0019)
 *   operatorAudit/{entryId}                                     (server only: super admins' account actions, ADR-0023)
 *   operatorNotifications/{id}                                  (server writes, super admins read: ADR-0024)
 *   waitlist/{e164}                                           (landing page, create only)
 */
export const COLLECTIONS = {
  businesses: "businesses",
  members: "members",
  services: "services",
  staff: "staff",
  exceptions: "exceptions",
  clients: "clients",
  appointments: "appointments",
  slotLocks: "slotLocks",
  auditLog: "auditLog",
  conversations: "conversations",
  messages: "messages",
  conversationKeys: "conversationKeys",
  invitations: "invitations",
  reminders: "reminders",
  payments: "payments",
  whatsappNumbers: "whatsappNumbers",
  webhookEvents: "webhookEvents",
  providerMessages: "providerMessages",
  deadLetters: "deadLetters",
  paymentRefs: "paymentRefs",
  paymentEvents: "paymentEvents",
  calls: "calls",
  voiceCalls: "voiceCalls",
  voiceNonces: "voiceNonces",
  pushDevices: "pushDevices",
  pushEvents: "pushEvents",
  pushTickets: "pushTickets",
  rateLimits: "rateLimits",
  invoices: "invoices",
  supportAccess: "supportAccess",
  platformAdmins: "platformAdmins",
  accountRequests: "accountRequests",
  operatorAudit: "operatorAudit",
  notifications: "notifications",
  operatorNotifications: "operatorNotifications",
  waitlist: "waitlist",
} as const;

export interface BusinessRecord<T> {
  name: string;
  type: BusinessType;
  defaultLanguage: Language;
  phone: string | null;
  timezone: string;
  openingHours: WeeklyHours;
  settings: BusinessSettings;
  /** True once the owner finished onboarding (services, staff, hours). */
  onboarded: boolean;
  ownerUid: string;
  /** WhatsApp number connected by Rdvia (`infra/scripts/link-whatsapp-number.mjs`), or absent. */
  whatsapp?: { phoneNumberId: string; displayPhone: string } | null;
  /** Plan, trial and paid period (ADR-0015). Set at creation; written only by the server. */
  subscription?: SubscriptionRecord<T>;
  createdAt: T;
  updatedAt: T;
}

/** `businesses/{businessId}.subscription`. Status is derived from the dates (`subscriptionStatus` in billing.ts). */
export interface SubscriptionRecord<T> {
  plan: PlanId;
  trialEndsAt: T;
  /** End of the last paid period; null before the first payment. */
  paidThrough: T | null;
  /** max(trialEndsAt, paidThrough), kept for the sweep's query of businesses that need an invoice. */
  coveredUntil: T;
  /** The invoice waiting for payment, or null. At most one is open. */
  openInvoiceId: string | null;
  /** Invoices issued so far; the next invoice number is this plus one. */
  invoiceCount: number;
  updatedAt: T;
}

/**
 * A request for payment of one monthly period (ADR-0015). Issued by the sweep before the period starts, paid outside
 * Rdvia and recorded by an operator. The period is fixed when the payment is recorded (`nextPeriod`).
 */
export interface InvoiceRecord<T> {
  /** Sequence number in the business (1, 2, …), shown as the invoice number. */
  number: number;
  plan: PlanId;
  amountMillimes: number;
  currency: "TND";
  periodStart: T;
  periodEnd: T;
  status: InvoiceStatus;
  /** Pay by this date to avoid the grace period: the end of what the business has. */
  dueAt: T;
  issuedAt: T;
  paidAt: T | null;
  /**
   * How the money was received. Reference: the bank transfer or cheque number, or the gateway payment id for `online`;
   * never card data. `recordedBy`: the operator's uid, or null when the gateway's verified status recorded it.
   */
  payment: { method: InvoicePaymentMethod; reference: string | null; recordedBy: string | null } | null;
  /**
   * The latest online checkout started by the owner (`billing.payOnline`), reused while open. Cleared when the amount
   * changes or the invoice is voided. Absent on invoices issued before online payment.
   */
  checkout?: InvoiceCheckout<T> | null;
  voidedAt: T | null;
  createdAt: T;
  updatedAt: T;
}

/** A gateway checkout page for an invoice. */
export interface InvoiceCheckout<T> {
  provider: PaymentProviderName;
  providerPaymentId: string;
  link: string;
  amountMillimes: number;
  expiresAt: T;
}

/**
 * A Rdvia operator (super admin) allowed to run the operator commands. Granted with infra/scripts/platform-admin.mjs
 * or by another super admin (`operator.setPlatformAdmin`, ADR-0023).
 */
export interface PlatformAdminRecord<T> {
  email: string | null;
  createdAt: T;
}

/**
 * `businesses/{businessId}/supportAccess/{uid}`: a Rdvia operator opened this business (ADR-0022). Until `expireAt`
 * the operator reads it and runs its commands like its owner; each opening is written to the audit log. Written
 * only by the `api` function. Firestore TTL deletes the document some time after `expireAt`, so the rules and the
 * function compare the time themselves.
 */
export interface SupportAccessRecord<T> {
  openedAt: T;
  expireAt: T;
}

/**
 * `operatorAudit/{entryId}`: what a super admin did outside a business (ADR-0023): deleting, blocking or unblocking an
 * account, giving or taking away the super admin role, setting a password or sending a reset link, and deleting a
 * business (whose own audit log goes with it). Ids only, no personal data (never the password). Written only by the `api` function, read by no client; deleted after
 * AUDIT_RETENTION_DAYS (TTL).
 */
export interface OperatorAuditRecord<T> {
  actor: { type: "operator"; uid: string };
  action:
    | "account.delete"
    | "account.disable"
    | "account.enable"
    | "platformAdmin.grant"
    | "platformAdmin.revoke"
    | "account.setPassword"
    | "account.sendPasswordReset"
    | "business.delete";
  target: { type: "account" | "business"; id: string };
  correlationId: string;
  at: T;
  expireAt: T;
}

export const ACCOUNT_REQUEST_STATUSES = ["pending", "approved", "rejected"] as const;
export type AccountRequestStatus = (typeof ACCOUNT_REQUEST_STATUSES)[number];

/**
 * A new account asking to use Rdvia (ADR-0019): it may create a business once a Rdvia operator approves it. No
 * personal data: operators see the email from Firebase Auth, through the `api` function.
 */
export interface AccountRequestRecord<T> {
  status: AccountRequestStatus;
  requestedAt: T;
  decidedAt: T | null;
  /** The operator who approved or rejected it. */
  decidedBy: string | null;
}

export interface MemberRecord<T> {
  role: Role;
  email: string | null;
  createdAt: T;
  /** Push preferences (ADR-0012); missing means all on. */
  notifications?: NotificationPrefs;
}

export interface ServiceRecord<T> extends Omit<ServiceInput, "name" | "deposit"> {
  name: LocalizedText;
  deposit: DepositRule;
  updatedAt: T;
}

export interface StaffRecord<T> extends StaffInput {
  updatedAt: T;
}

export interface ExceptionRecord<T> extends ExceptionInput {
  updatedAt: T;
}

export interface ClientRecord<T> {
  name: string;
  phone: string;
  preferredLanguage: Language;
  /**
   * Opt-in to WhatsApp messages from this business (reminders, booking updates), with when and where it was given
   * (https://developers.facebook.com/docs/whatsapp/overview/getting-opt-in). Reminders are only sent when granted.
   */
  consent: { whatsapp: { granted: boolean; at: T; source: Channel } };
  /** Attendance counters, updated when an appointment is marked completed or no-show. Absent until the first. */
  stats?: { completed: number; noShows: number };
  createdAt: T;
  updatedAt: T;
}

export interface AppointmentRecord<T> {
  clientId: string;
  /** Denormalised for the agenda; removed when the client is deleted. */
  clientName: string | null;
  serviceId: string;
  staffId: string;
  startAt: T;
  endAt: T;
  /** End of the service plus buffer: the time the staff member is blocked until. */
  blockedUntil: T;
  status: AppointmentStatus;
  reasonCategory: ReasonCategory;
  channel: Channel;
  /** `operator`: a Rdvia operator working in the business with support access (ADR-0022). */
  createdBy: { type: "member"; uid: string } | { type: "operator"; uid: string } | { type: "ai" } | { type: "client" };
  /** Slot lock document ids held while the appointment is active. */
  lockIds: string[];
  /**
   * Deposit hold for bookings made by the AI when the service needs a deposit: the appointment is
   * `pending_deposit` until the payment is confirmed, and cancelled at `holdUntil` if unpaid. Absent otherwise.
   */
  deposit?: {
    amountMillimes: number;
    holdUntil: T;
    /** Latest payment link created for this appointment. */
    paymentId: string | null;
    paidAt: T | null;
  } | null;
  createdAt: T;
  updatedAt: T;
}

/** One reminder of an appointment. Planned at booking and on every move; sent by the reminder tasks (ADR-0009). */
export interface ReminderRecord<T> {
  appointmentId: string;
  offsetMin: ReminderOffset;
  dueAt: T;
  status: ReminderStatus;
  skipReason: ReminderSkipReason | null;
  /** Outbound message id once sent (in the client's conversation). */
  messageId: string | null;
  attempts: number;
  createdAt: T;
  updatedAt: T;
}

/** A deposit payment link and its outcome (ADR-0010). Only verified gateway data changes `status`. */
export interface PaymentRecord<T> {
  appointmentId: string;
  clientId: string;
  amountMillimes: number;
  provider: PaymentProviderName;
  /** Gateway payment id. Not secret, but only shown to members. */
  providerPaymentId: string;
  status: PaymentStatus;
  /** Hosted payment page sent to the client. */
  link: string;
  /** Gateway payment method once paid (card, wallet, …). */
  method: string | null;
  expiresAt: T;
  paidAt: T | null;
  createdAt: T;
  updatedAt: T;
}

/** Server-only index from a gateway payment id to the business payment. */
export interface PaymentRefRecord<T> {
  businessId: string;
  /** `deposit` (absent on older refs): `paymentId` is a `payments` document. `invoice`: it is an invoice id. */
  kind?: "deposit" | "invoice";
  paymentId: string;
  createdAt: T;
}

/** A verified gateway webhook event, stored once by event id; processed by the `processPayment` task. */
export interface PaymentEventRecord<T> {
  provider: PaymentProviderName;
  providerEventId: string;
  providerPaymentId: string;
  /** What the webhook announced. The task verifies it with the gateway before acting. */
  announced: "succeeded" | "failed";
  status: "queued" | "done" | "dead";
  receivedAt: T;
  updatedAt: T;
  expireAt: T;
}

export interface AuditLogRecord<T> {
  actor: { type: "member"; uid: string } | { type: "operator"; uid: string } | { type: "ai" } | { type: "system" };
  action: string;
  target: { type: string; id: string };
  correlationId: string;
  at: T;
  /** Deleted after AUDIT_RETENTION_DAYS (TTL). */
  expireAt: T;
}

/**
 * One client's thread on a channel. Created by the webhook pipeline on the first inbound message. The client is
 * identified by phone number when WhatsApp sends one (`wa_id`), and by the business-scoped user id otherwise
 * (users with a WhatsApp username may not expose their number).
 */
export interface ConversationRecord<T> {
  channel: "whatsapp";
  /** E.164 phone number, when known. */
  clientPhone: string | null;
  /** WhatsApp business-scoped user id (BSUID), when sent. */
  clientUserId: string | null;
  /** WhatsApp profile name, as shown to the business. */
  profileName: string | null;
  /** Linked client record once the client booked, else null. */
  clientId: string | null;
  mode: ConversationMode;
  /** Set when the AI hands off or a message could not be handled; cleared when a member takes over or replies. */
  needsAttention: boolean;
  handoffReason: HandoffReason | null;
  /** Anchor of the 24-hour customer service window. */
  lastInboundAt: T | null;
  /** Id of the last inbound message: a task only answers if no newer message arrived (debounce). */
  lastInboundMessageId: string | null;
  lastMessageAt: T;
  lastMessagePreview: string;
  lastMessageDirection: MessageDirection;
  /** Inbound messages since a member last opened the conversation. */
  unreadCount: number;
  createdAt: T;
  updatedAt: T;
}

/** `operator`: a Rdvia operator answering for the business with support access (ADR-0022). */
export type MessageSender =
  | { type: "client" }
  | { type: "ai" }
  | { type: "member"; uid: string }
  | { type: "operator"; uid: string }
  | { type: "system" };

export interface MessageRecord<T> {
  direction: MessageDirection;
  sender: MessageSender;
  /**
   * `unsupported`: an inbound type Rdvia does not handle yet (image, audio, …); only its type is kept.
   * `voice`: a turn of a WhatsApp call, as transcribed (client) or spoken (assistant); `callId` links the call.
   */
  kind: "text" | "template" | "unsupported" | "voice";
  text: string | null;
  template: { name: string; language: string; params: string[] } | null;
  /** Original WhatsApp type for unsupported messages (e.g. `image`). */
  providerType: string | null;
  /** Inbound: `received`; outbound: delivery status from the provider. */
  status: "received" | OutboundStatus;
  error: { code: string; title: string } | null;
  /** Call document id (`calls/{callId}`) for voice turns; absent on other messages. */
  callId?: string;
  createdAt: T;
  updatedAt: T;
  /** Firestore TTL deletes the message after this time (MESSAGE_RETENTION_DAYS). */
  expireAt: T;
}

export interface InvitationRecord<T> {
  role: "staff";
  /** Optional: when set, only an account with this email can accept. Lower-cased. */
  email: string | null;
  /** SHA-256 (hex) of the secret token in the invitation link. The token itself is never stored. */
  tokenHash: string;
  status: "pending" | "accepted" | "revoked";
  createdBy: string;
  acceptedBy: string | null;
  expiresAt: T;
  createdAt: T;
  updatedAt: T;
}

/** Server-only routing: which business a WhatsApp phone number id belongs to. */
export interface WhatsAppNumberRecord<T> {
  businessId: string;
  displayPhone: string;
  createdAt: T;
}

/** Normalised inbound WhatsApp message, stored by the webhook and processed by the `processInbound` task. */
export interface InboundMessageEvent {
  /** Provider message id (wamid). Stored, never logged. */
  providerMessageId: string;
  /** Sender phone number in E.164, when WhatsApp sends it. */
  fromPhone: string | null;
  fromUserId: string | null;
  profileName: string | null;
  /** Epoch ms from the provider timestamp. */
  sentAt: number;
  type: string;
  text: string | null;
}

export interface WebhookEventRecord<T> {
  provider: "whatsapp";
  kind: "message";
  businessId: string;
  phoneNumberId: string;
  message: InboundMessageEvent;
  status: "queued" | "done" | "dead";
  receivedAt: T;
  updatedAt: T;
  expireAt: T;
}

/** Server-only index from a provider message id (hashed) to the stored outbound message, for status webhooks. */
export interface ProviderMessageRecord<T> {
  businessId: string;
  conversationId: string;
  messageId: string;
  createdAt: T;
  expireAt: T;
}

/** A task that failed on its last allowed attempt. Reviewed by the team; payload holds ids only. */
export interface DeadLetterRecord<T> {
  queue: string;
  payload: Record<string, string>;
  error: string;
  attempts: number;
  correlationId: string;
  createdAt: T;
  /** Deleted after DEAD_LETTER_RETENTION_DAYS (TTL). */
  expireAt: T;
}

/** Calls of one user to one rate-limit bucket in one fixed window (ADR-0013). Server only. */
export interface RateLimitRecord<T> {
  uid: string;
  bucket: string;
  count: number;
  windowStart: T;
  /** End of the window plus a margin; TTL deletes the counter. */
  expireAt: T;
}

/**
 * A WhatsApp call to the business (ADR-0011). Created by the webhook on Meta's `connect` event; the voice turns are
 * messages of the client's conversation. Holds no phone number: the conversation has it.
 */
export interface CallRecord<T> {
  channel: "whatsapp";
  direction: "inbound";
  conversationId: string;
  clientId: string | null;
  status: CallStatus;
  rejectReason: CallRejectReason | null;
  endReason: CallEndReason | null;
  /** Language the assistant speaks on this call. */
  language: "en" | "fr" | "ar";
  /** Agent turns answered so far. */
  turns: number;
  /** True when the business recorded the call (the caller heard the notice). */
  recorded: boolean;
  /** Storage object once the worker uploaded the recording, else null. */
  recordingPath: string | null;
  startedAt: T;
  answeredAt: T | null;
  endedAt: T | null;
  /** From Meta's terminate webhook. */
  durationSec: number | null;
  createdAt: T;
  updatedAt: T;
  /** Firestore TTL: same retention as messages. */
  expireAt: T;
}

/** Server-only index from a WhatsApp call id (hashed) to its business, used by the voice worker endpoints. */
export interface VoiceCallRecord<T> {
  businessId: string;
  phoneNumberId: string;
  conversationId: string;
  /** Provider call id (`wacid.…`). Stored, never logged. */
  providerCallId: string;
  /** Webhook events already applied (`connect`, `terminate`): Meta retries are no-ops. */
  events: string[];
  createdAt: T;
  expireAt: T;
}

/** Server-only: a device that receives pushes for the user signed in on it (ADR-0012). */
export interface PushDeviceRecord<T> {
  uid: string;
  /** Expo push token. Stored, never logged. */
  token: string;
  platform: PushPlatform;
  /** Language of the app on this device: pushes are written in it. */
  language: "en" | "fr" | "ar";
  createdAt: T;
  updatedAt: T;
}

/** Server-only: one event to notify about, created once per trigger event and sent by the `sendPush` task. */
export interface PushEventRecord<T> {
  businessId: string;
  content: PushContent;
  data: PushData;
  status: "queued" | "sent" | "skipped" | "dead";
  /** Devices (`pushDevices` ids) Expo accepted the push for: a retried task skips them. */
  sentTo: string[];
  createdAt: T;
  expireAt: T;
}

/** Server-only: an accepted Expo push ticket whose receipt is still to be checked. */
export interface PushTicketRecord<T> {
  /** Device the message went to (`pushDevices` id), to delete it if the receipt says it is gone. */
  deviceId: string;
  checkAfter: T;
  expireAt: T;
}
