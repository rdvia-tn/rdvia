import { z } from "zod";
import {
  businessProfileSchema,
  businessSettingsSchema,
  clientInputSchema,
  exceptionInputSchema,
  idSchema,
  instantSchema,
  localDateSchema,
  serviceInputSchema,
  staffInputSchema,
  weeklyHoursSchema,
} from "./schemas.js";
import { CONVERSATION_MODES, MAX_TEXT_LENGTH } from "./messaging.js";
import {
  BILLING_PAYMENT_METHODS,
  MAX_TRIAL_EXTENSION_DAYS,
  PLAN_IDS,
  type InvoicePaymentMethod,
  type PlanId,
  type SubscriptionStatus,
} from "./billing.js";
import { notificationPrefsSchema, PUSH_PLATFORMS, pushLanguageSchema, pushTokenSchema } from "./push.js";
import type { BusinessType, Language, Role } from "./constants.js";
import type { AccountRequestStatus } from "./records.js";

const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .regex(/^[^\s@]+@[^\s@]+[.][^\s@]{2,}$/, "invalid email");

/**
 * Commands accepted by the `api` callable function. Every write to tenant data goes through one of these:
 * the server validates the payload with this schema, checks the caller's role for `businessId`, applies
 * the change and writes an audit log entry. Clients never write tenant documents directly.
 */
const tenant = { businessId: idSchema };

/** Shortest password Rdvia accepts: at sign-up and when a super admin sets one (ADR-0023). */
export const MIN_PASSWORD_LENGTH = 8;
/** Longest password a super admin may set. */
export const MAX_PASSWORD_LENGTH = 128;

export const commandSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("business.create"), profile: businessProfileSchema }).strict(),
  z.object({ type: z.literal("business.update"), ...tenant, profile: businessProfileSchema }).strict(),
  z.object({ type: z.literal("business.setSettings"), ...tenant, settings: businessSettingsSchema }).strict(),
  z.object({ type: z.literal("business.setOpeningHours"), ...tenant, openingHours: weeklyHoursSchema }).strict(),
  z.object({ type: z.literal("business.completeOnboarding"), ...tenant }).strict(),

  z
    .object({
      type: z.literal("service.upsert"),
      ...tenant,
      serviceId: idSchema.optional(),
      service: serviceInputSchema,
    })
    .strict(),
  z
    .object({ type: z.literal("staff.upsert"), ...tenant, staffId: idSchema.optional(), staff: staffInputSchema })
    .strict(),
  z
    .object({
      type: z.literal("exception.upsert"),
      ...tenant,
      exceptionId: idSchema.optional(),
      exception: exceptionInputSchema,
    })
    .strict(),
  z.object({ type: z.literal("exception.delete"), ...tenant, exceptionId: idSchema }).strict(),

  z
    .object({
      type: z.literal("availability.get"),
      ...tenant,
      serviceId: idSchema,
      staffId: idSchema.optional(),
      date: localDateSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal("appointment.create"),
      ...tenant,
      serviceId: idSchema,
      staffId: idSchema,
      startAt: instantSchema,
      reasonCategory: z.string().min(1).max(40),
      client: clientInputSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal("appointment.setStatus"),
      ...tenant,
      appointmentId: idSchema,
      status: z.enum(["confirmed", "cancelled", "completed", "no_show"]),
    })
    .strict(),

  z.object({ type: z.literal("client.export"), ...tenant, clientId: idSchema }).strict(),
  z.object({ type: z.literal("client.delete"), ...tenant, clientId: idSchema }).strict(),

  z
    .object({
      type: z.literal("conversation.reply"),
      ...tenant,
      conversationId: idSchema,
      text: z.string().trim().min(1).max(MAX_TEXT_LENGTH),
    })
    .strict(),
  z
    .object({
      type: z.literal("conversation.setMode"),
      ...tenant,
      conversationId: idSchema,
      mode: z.enum(CONVERSATION_MODES),
    })
    .strict(),
  z.object({ type: z.literal("conversation.markRead"), ...tenant, conversationId: idSchema }).strict(),

  z.object({ type: z.literal("invitation.create"), ...tenant, email: emailSchema.nullable() }).strict(),
  z.object({ type: z.literal("invitation.revoke"), ...tenant, invitationId: idSchema }).strict(),
  /** Accepting is done by someone who is not a member yet: no top-level businessId, so no role check. */
  z
    .object({
      type: z.literal("invitation.accept"),
      invitation: z.object({ businessId: idSchema, invitationId: idSchema }).strict(),
      token: z.string().regex(/^[A-Za-z0-9_-]{32,128}$/, "invalid token"),
    })
    .strict(),
  z.object({ type: z.literal("member.remove"), ...tenant, uid: z.string().min(1).max(128) }).strict(),

  /**
   * Account and business lifecycle (ADR-0014). Each needs a recent sign-in (RECENT_SIGN_IN_MS).
   * Transfer: the owner hands the business to one of its staff, and becomes staff.
   */
  z.object({ type: z.literal("business.transferOwnership"), ...tenant, uid: z.string().min(1).max(128) }).strict(),
  /** The owner closes the business: all its data is deleted. `confirmName` must be the business name. */
  z.object({ type: z.literal("business.delete"), ...tenant, confirmName: z.string().trim().min(1).max(200) }).strict(),
  /**
   * The caller deletes their own account: leaves every business, loses their devices and sign-in. Refused while they
   * own a business (transfer or delete it first). No top-level businessId: it acts on the caller only.
   */
  z.object({ type: z.literal("account.delete") }).strict(),

  /** A payment taken after its hold expired (`paid_late`) was refunded by the team outside Rdvia. */
  z.object({ type: z.literal("payment.markRefunded"), ...tenant, paymentId: idSchema }).strict(),
  /** Short-lived link to play a call recording (owners only; recordings are personal data). */
  z.object({ type: z.literal("call.recordingUrl"), ...tenant, callId: idSchema }).strict(),

  /**
   * Push notifications (ADR-0012). A device belongs to the signed-in user, not to a business: no top-level businessId.
   * Registering moves the token to the caller, so a shared phone never notifies the previous user.
   */
  z
    .object({
      type: z.literal("device.register"),
      token: pushTokenSchema,
      platform: z.enum(PUSH_PLATFORMS),
      language: pushLanguageSchema,
    })
    .strict(),
  z.object({ type: z.literal("device.unregister"), token: pushTokenSchema }).strict(),
  /** The caller's own notification preferences in this business. */
  z.object({ type: z.literal("member.setNotifications"), ...tenant, notifications: notificationPrefsSchema }).strict(),

  /** Billing (ADR-0015). The owner chooses the plan: it applies now and to the open invoice, if any. */
  z.object({ type: z.literal("billing.selectPlan"), ...tenant, plan: z.enum(PLAN_IDS) }).strict(),
  /** The owner pays an open invoice online: returns the gateway's checkout page (ADR-0015, online payment). */
  z.object({ type: z.literal("billing.payOnline"), ...tenant, invoiceId: idSchema }).strict(),
  /**
   * Operator commands (PLATFORM_ADMIN_COMMANDS): run by a Rdvia operator listed in `platformAdmins`, who is not a
   * member of the business. Payments are received outside Rdvia (bank transfer, cash, cheque) and recorded here.
   */
  z.object({ type: z.literal("billing.get"), ...tenant }).strict(),
  z
    .object({
      type: z.literal("billing.recordPayment"),
      ...tenant,
      invoiceId: idSchema,
      method: z.enum(BILLING_PAYMENT_METHODS),
      /** Bank transfer or cheque number. Never card data. */
      reference: z.string().trim().min(1).max(80).nullable(),
    })
    .strict(),
  z.object({ type: z.literal("billing.voidInvoice"), ...tenant, invoiceId: idSchema }).strict(),
  z
    .object({
      type: z.literal("billing.extendTrial"),
      ...tenant,
      days: z.number().int().min(1).max(MAX_TRIAL_EXTENSION_DAYS),
    })
    .strict(),

  /**
   * Approval of new accounts (ADR-0019). A new account asks once (idempotent); it may create a business after an
   * operator approves it. Operators list the pending requests and decide (PLATFORM_ADMIN_COMMANDS).
   */
  z.object({ type: z.literal("account.requestAccess") }).strict(),
  z.object({ type: z.literal("accountRequest.list") }).strict(),
  z
    .object({ type: z.literal("accountRequest.decide"), uid: idSchema, decision: z.enum(["approve", "reject"]) })
    .strict(),

  /**
   * Support access (ADR-0022, PLATFORM_ADMIN_COMMANDS). Operators list every business and every account, and open a
   * business: for SUPPORT_ACCESS_MINUTES they read it and run its commands like its owner, except
   * SUPPORT_BLOCKED_COMMANDS. Each opening is written to the business's audit log.
   */
  z.object({ type: z.literal("operator.listBusinesses") }).strict(),
  /** One page of accounts; `pageToken` is the `nextPageToken` of the page before. */
  z.object({ type: z.literal("operator.listUsers"), pageToken: z.string().min(1).max(2000).optional() }).strict(),
  z.object({ type: z.literal("support.open"), ...tenant }).strict(),
  z.object({ type: z.literal("support.close"), ...tenant }).strict(),

  /**
   * Super admins manage any account (ADR-0023, PLATFORM_ADMIN_COMMANDS), never their own and never another super
   * admin's (remove that role first): delete it (refused while it owns a business), block or unblock its sign-in, and
   * give or take away the super admin role. Each change is written to `operatorAudit`.
   */
  z.object({ type: z.literal("operator.deleteAccount"), uid: idSchema }).strict(),
  z.object({ type: z.literal("operator.setAccountDisabled"), uid: idSchema, disabled: z.boolean() }).strict(),
  z.object({ type: z.literal("operator.setPlatformAdmin"), uid: idSchema, admin: z.boolean() }).strict(),
  /**
   * A super admin changes a business's details (name, type, main language, phone) from the businesses list, without
   * opening it (ADR-0023). Recorded in the business's audit log as `business.update` by an operator.
   */
  z.object({ type: z.literal("operator.updateBusiness"), ...tenant, profile: businessProfileSchema }).strict(),
  /**
   * Passwords, with the same limits as blocking: set a new one (the account's sessions end; never logged or stored by
   * Rdvia), or record a reset so the dashboard has Firebase email the account its reset link.
   */
  z
    .object({
      type: z.literal("operator.setPassword"),
      uid: idSchema,
      password: z.string().min(MIN_PASSWORD_LENGTH).max(MAX_PASSWORD_LENGTH),
    })
    .strict(),
  z.object({ type: z.literal("operator.sendPasswordReset"), uid: idSchema }).strict(),
]);
export type Command = z.infer<typeof commandSchema>;
export type CommandType = Command["type"];

/** Commands only owners may run. Everything else is open to owners and staff of the business. */
export const OWNER_ONLY_COMMANDS: ReadonlySet<CommandType> = new Set<CommandType>([
  "business.update",
  "business.setSettings",
  "business.setOpeningHours",
  "business.completeOnboarding",
  "service.upsert",
  "staff.upsert",
  "exception.upsert",
  "exception.delete",
  "client.export",
  "client.delete",
  "invitation.create",
  "invitation.revoke",
  "member.remove",
  "business.transferOwnership",
  "business.delete",
  "call.recordingUrl",
  "payment.markRefunded",
  "billing.selectPlan",
  "billing.payOnline",
]);

/**
 * Commands only Rdvia operators may run (a `platformAdmins/{uid}` document), on any business. They are checked
 * instead of the member role, never in addition to it.
 */
export const PLATFORM_ADMIN_COMMANDS: ReadonlySet<CommandType> = new Set<CommandType>([
  "billing.get",
  "billing.recordPayment",
  "billing.voidInvoice",
  "billing.extendTrial",
  "accountRequest.list",
  "accountRequest.decide",
  "operator.listBusinesses",
  "operator.listUsers",
  "support.open",
  "support.close",
  "operator.deleteAccount",
  "operator.setAccountDisabled",
  "operator.setPlatformAdmin",
  "operator.updateBusiness",
  "operator.setPassword",
  "operator.sendPasswordReset",
]);

/**
 * Commands a Rdvia operator cannot run in a business opened with support access (ADR-0022): notification preferences
 * belong to a member. Everything the owner does, deleting the business, handing it over and inviting included, is
 * open to super admins (ADR-0023).
 */
export const SUPPORT_BLOCKED_COMMANDS: ReadonlySet<CommandType> = new Set<CommandType>(["member.setNotifications"]);

/** A business in the operators' list (ADR-0022). The owner's email comes from Firebase Auth. */
export interface OperatorBusinessView {
  businessId: string;
  name: string;
  type: BusinessType;
  /** The language the assistant uses with clients first. */
  defaultLanguage: Language;
  /** The business's own phone (E.164), not a person's. */
  phone: string | null;
  onboarded: boolean;
  createdAt: string;
  owner: { uid: string; email: string | null };
  members: number;
  /** Null for a business created before billing. */
  subscription: { plan: PlanId; status: SubscriptionStatus; coveredUntil: string } | null;
}

/** An account in the operators' list (ADR-0022), from Firebase Auth. */
export interface OperatorUserView {
  uid: string;
  email: string | null;
  name: string | null;
  /** Firebase Auth provider ids, e.g. "password", "google.com". */
  providers: string[];
  createdAt: string | null;
  lastSignInAt: string | null;
  disabled: boolean;
  /** A Rdvia operator (the `pa` claim). */
  operator: boolean;
  /** The businesses the account belongs to, from its role claims. */
  memberships: { businessId: string; role: Role }[];
}

/** A pending account request in API responses (ADR-0019). Email and sign-in methods come from Firebase Auth. */
export interface AccountRequestView {
  uid: string;
  email: string | null;
  /** Firebase Auth provider ids, e.g. "password", "google.com". */
  providers: string[];
  requestedAt: string;
}

/** A subscription in API responses (ISO times). */
export interface SubscriptionView {
  plan: PlanId;
  trialEndsAt: string;
  paidThrough: string | null;
  coveredUntil: string;
  openInvoiceId: string | null;
}

/** An invoice in API responses (ISO times). */
export interface InvoiceView {
  invoiceId: string;
  number: number;
  plan: PlanId;
  amountMillimes: number;
  status: "open" | "paid" | "void";
  periodStart: string;
  periodEnd: string;
  dueAt: string;
  issuedAt: string;
  paidAt: string | null;
  payment: { method: InvoicePaymentMethod; reference: string | null } | null;
}

export interface Slot {
  staffId: string;
  startAt: string;
  endAt: string;
}

/** Result payload per command type. */
export interface CommandResults {
  "business.create": { businessId: string };
  "business.update": { ok: true };
  "business.setSettings": { ok: true };
  "business.setOpeningHours": { ok: true };
  "business.completeOnboarding": { ok: true };
  "service.upsert": { serviceId: string };
  "staff.upsert": { staffId: string };
  "exception.upsert": { exceptionId: string };
  "exception.delete": { ok: true };
  "availability.get": { slots: Slot[] };
  "appointment.create": { appointmentId: string; clientId: string };
  "appointment.setStatus": { ok: true };
  "client.export": {
    client: Record<string, unknown>;
    appointments: Record<string, unknown>[];
    /** Conversations with this client, each with its messages. */
    conversations: Record<string, unknown>[];
    payments: Record<string, unknown>[];
    /** WhatsApp calls with this client (metadata; transcripts are in the conversations, audio is not exported). */
    calls: Record<string, unknown>[];
  };
  "client.delete": { ok: true; appointmentsAnonymised: number; conversationsDeleted: number };
  "conversation.reply": { messageId: string };
  "conversation.setMode": { ok: true };
  "conversation.markRead": { ok: true };
  "invitation.create": { invitationId: string; token: string; expiresAt: string };
  "invitation.revoke": { ok: true };
  "invitation.accept": { businessId: string };
  "member.remove": { ok: true };
  "business.transferOwnership": { ok: true };
  "business.delete": { ok: true; members: number };
  "account.delete": { ok: true; businessesLeft: number };
  "payment.markRefunded": { ok: true };
  "call.recordingUrl": { url: string; expiresAt: string };
  "device.register": { ok: true };
  "device.unregister": { ok: true };
  "member.setNotifications": { ok: true };
  "billing.selectPlan": { ok: true };
  /** Checkout page of the gateway, open until `expiresAt` (ISO). */
  "billing.payOnline": { link: string; expiresAt: string };
  "billing.get": {
    business: { name: string; ownerUid: string };
    subscription: SubscriptionView;
    /** Most recent first (at most 24). */
    invoices: InvoiceView[];
  };
  "billing.recordPayment": { ok: true; paidThrough: string };
  "billing.voidInvoice": { ok: true };
  "billing.extendTrial": { ok: true; trialEndsAt: string };
  "account.requestAccess": { status: AccountRequestStatus };
  /** Oldest first (at most 100). */
  "accountRequest.list": { requests: AccountRequestView[] };
  "accountRequest.decide": { ok: true; status: AccountRequestStatus };
  /** Newest first. `truncated`: there are more than the list holds. */
  "operator.listBusinesses": { businesses: OperatorBusinessView[]; truncated: boolean };
  "operator.listUsers": { users: OperatorUserView[]; nextPageToken: string | null };
  /** `expiresAt` (ISO): when the access ends unless it is opened again. */
  "support.open": { ok: true; expiresAt: string };
  "support.close": { ok: true };
  "operator.deleteAccount": { ok: true; businessesLeft: number };
  "operator.setAccountDisabled": { ok: true; disabled: boolean };
  "operator.setPlatformAdmin": { ok: true; admin: boolean };
  "operator.updateBusiness": { ok: true };
  "operator.setPassword": { ok: true };
  /** The address the dashboard sends the reset email to. */
  "operator.sendPasswordReset": { ok: true; email: string };
}

/** Error codes returned in `HttpsError.details.code` for domain failures. */
export const DOMAIN_ERROR_CODES = [
  "slot_unavailable",
  "outside_hours",
  "closed",
  "too_soon",
  "too_far",
  "misaligned",
  "staff_cannot_perform",
  "inactive",
  "invalid_reason",
  "invalid_transition",
  "not_found",
  "window_closed",
  "send_failed",
  "no_recipient",
  "invitation_invalid",
  "membership_limit",
  "cannot_remove_member",
  "deposit_not_required",
  "deposit_expired",
  "already_paid",
  "payment_unavailable",
  "recording_unavailable",
  "recent_login_required",
  "owner_of_business",
  "confirmation_mismatch",
  "cannot_transfer",
  /** The plan does not allow it (more members than the plan includes). */
  "plan_limit",
  /** The business has no subscription record (created before billing). */
  "no_subscription",
  /** A new account creates a business only after a Rdvia operator approves it (ADR-0019). */
  "account_not_approved",
  /** A super admin acting on their own account from the users list (ADR-0023). */
  "own_account",
  /** The account is a super admin: take that role away first (ADR-0023). */
  "super_admin_account",
  /** The account to delete still owns a business (ADR-0023). */
  "account_owns_business",
  /** The account has no email address to send a password reset link to (ADR-0023). */
  "account_without_email",
] as const;
export type DomainErrorCode = (typeof DOMAIN_ERROR_CODES)[number];
