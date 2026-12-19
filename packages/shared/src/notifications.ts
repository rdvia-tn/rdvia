/**
 * In-app notifications (ADR-0024): what the team and Rdvia's super admins see under the dashboard's bell. Written
 * only by the functions, in the same write as the change they report. They hold ids and values that name no one
 * (a service id, a start time, a business type): the dashboard reads client and team names from the records
 * themselves, so deleting a client or an account leaves no name behind in the notifications.
 */
import type { BusinessType } from "./constants.js";
import type { AuditLogRecord } from "./records.js";

/** Notifications are deleted this many days after they were written (Firestore TTL on `expireAt`). */
export const NOTIFICATION_RETENTION_DAYS = 30;
/** The most the bell lists from one feed. */
export const NOTIFICATION_LIST_SIZE = 30;

/** Who in a business reads a notification: every member, or the owner only (and a super admin with support access). */
export const NOTIFICATION_AUDIENCES = ["team", "owners"] as const;
export type NotificationAudience = (typeof NOTIFICATION_AUDIENCES)[number];

/**
 * The business actions (audit log `action`) that notify, and who is told. Bookings and the team concern everyone;
 * settings, billing, client data and support access concern the owner. Actions left out are plumbing nobody acts
 * on (a client created with their first booking, a deposit link created, a member's own push preferences, …).
 */
export const BUSINESS_NOTIFICATIONS = {
  "appointment.create": "team",
  "appointment.confirmed": "team",
  "appointment.cancelled": "team",
  "appointment.completed": "team",
  "appointment.no_show": "team",
  "appointment.reschedule": "team",
  "appointment.deposit_paid": "team",
  "appointment.hold_expired": "team",
  "member.add": "team",
  "member.remove": "team",
  "member.leave": "team",
  "business.transferOwnership": "team",
  "business.create": "owners",
  "business.update": "owners",
  "business.setSettings": "owners",
  "business.setOpeningHours": "owners",
  "business.completeOnboarding": "owners",
  "service.create": "owners",
  "service.update": "owners",
  "staff.create": "owners",
  "staff.update": "owners",
  "exception.create": "owners",
  "exception.update": "owners",
  "exception.delete": "owners",
  "invitation.create": "owners",
  "invitation.revoke": "owners",
  "client.delete": "owners",
  "client.export": "owners",
  "payment.refunded": "owners",
  "payment.paid_late": "owners",
  "invoice.issue": "owners",
  "invoice.paid": "owners",
  "invoice.void": "owners",
  "billing.selectPlan": "owners",
  "billing.extendTrial": "owners",
  "support.open": "owners",
  "support.close": "owners",
} as const satisfies Record<string, NotificationAudience>;
export type BusinessNotificationAction = keyof typeof BUSINESS_NOTIFICATIONS;

export const BUSINESS_NOTIFICATION_ACTIONS = Object.keys(BUSINESS_NOTIFICATIONS) as BusinessNotificationAction[];

export function isBusinessNotificationAction(action: string): action is BusinessNotificationAction {
  return Object.hasOwn(BUSINESS_NOTIFICATIONS, action);
}

/** Who reads a notification about this audit action, or null when it does not notify. */
export function notificationAudience(action: string): NotificationAudience | null {
  return isBusinessNotificationAction(action) ? BUSINESS_NOTIFICATIONS[action] : null;
}

/**
 * What a business notification says beyond its action and target. Appointments: the service, staff member, start
 * (epoch ms) and client id, to name the client from the client record. Invoices: their number.
 */
export interface NotificationDetails {
  serviceId?: string;
  staffId?: string;
  startAt?: number;
  clientId?: string;
  invoiceNumber?: number;
}

/**
 * `businesses/{businessId}/notifications/{auditEntryId}`: one change in the business, written with its audit entry
 * (same id). Members read those for the team; the owner reads them all.
 */
export interface NotificationRecord<T> {
  action: BusinessNotificationAction;
  actor: AuditLogRecord<T>["actor"];
  target: { type: string; id: string };
  audience: NotificationAudience;
  details: NotificationDetails;
  at: T;
  /** Deleted after NOTIFICATION_RETENTION_DAYS (TTL). */
  expireAt: T;
}

/**
 * What Rdvia's super admins are told, across the platform: new accounts and their approval (ADR-0019), businesses
 * created, joined, paid for or deleted, what another super admin did to an account (ADR-0023), and sign-ups on the
 * landing page's waitlist.
 */
export const OPERATOR_NOTIFICATION_ACTIONS = [
  "account.request",
  "account.approved",
  "account.rejected",
  "business.create",
  "business.delete",
  "member.add",
  "invoice.paid",
  "account.delete",
  "account.disable",
  "account.enable",
  "platformAdmin.grant",
  "platformAdmin.revoke",
  "account.setPassword",
  "account.sendPasswordReset",
  "waitlist.signup",
] as const;
export type OperatorNotificationAction = (typeof OPERATOR_NOTIFICATION_ACTIONS)[number];

/**
 * Who did what a super admin is told about: a signed-in account (`user`), a super admin (`operator`), Rdvia itself
 * (`system`: a payment confirmed by the gateway) or someone on the landing page (`visitor`).
 */
export type OperatorNotificationActor =
  { type: "user"; uid: string } | { type: "operator"; uid: string } | { type: "system" } | { type: "visitor" };

/**
 * `operatorNotifications/{id}`: read by super admins only. `business`: the business it is about and its name then
 * (business data, not a person's), or null. `businessType`: what kind of business signed up to the waitlist. Never
 * an email address or a phone number: the Super admin page shows emails from Firebase Auth.
 */
export interface OperatorNotificationRecord<T> {
  action: OperatorNotificationAction;
  actor: OperatorNotificationActor;
  target: { type: "account" | "business" | "waitlist"; id: string };
  business: { id: string; name: string } | null;
  businessType: BusinessType | null;
  at: T;
  /** Deleted after NOTIFICATION_RETENTION_DAYS (TTL). */
  expireAt: T;
}
