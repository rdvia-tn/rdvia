import { createHash } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";
import { COLLECTIONS } from "@rdvia/shared";

/** Typed path helpers: every tenant path starts at businesses/{businessId}. */
export function paths(db: Firestore, businessId: string) {
  const business = db.collection(COLLECTIONS.businesses).doc(businessId);
  const conversations = business.collection(COLLECTIONS.conversations);
  return {
    business,
    member: (uid: string) => business.collection(COLLECTIONS.members).doc(uid),
    members: business.collection(COLLECTIONS.members),
    services: business.collection(COLLECTIONS.services),
    staff: business.collection(COLLECTIONS.staff),
    exceptions: business.collection(COLLECTIONS.exceptions),
    clients: business.collection(COLLECTIONS.clients),
    appointments: business.collection(COLLECTIONS.appointments),
    slotLocks: business.collection(COLLECTIONS.slotLocks),
    auditLog: business.collection(COLLECTIONS.auditLog),
    conversations,
    messages: (conversationId: string) => conversations.doc(conversationId).collection(COLLECTIONS.messages),
    conversationKeys: business.collection(COLLECTIONS.conversationKeys),
    invitations: business.collection(COLLECTIONS.invitations),
    reminders: business.collection(COLLECTIONS.reminders),
    payments: business.collection(COLLECTIONS.payments),
    calls: business.collection(COLLECTIONS.calls),
    invoices: business.collection(COLLECTIONS.invoices),
    supportAccess: business.collection(COLLECTIONS.supportAccess),
    notifications: business.collection(COLLECTIONS.notifications),
  };
}
export type TenantPaths = ReturnType<typeof paths>;

/** Server-only top-level collections of the messaging and payment pipelines. */
export function globalPaths(db: Firestore) {
  return {
    whatsappNumbers: db.collection(COLLECTIONS.whatsappNumbers),
    webhookEvents: db.collection(COLLECTIONS.webhookEvents),
    providerMessages: db.collection(COLLECTIONS.providerMessages),
    deadLetters: db.collection(COLLECTIONS.deadLetters),
    paymentRefs: db.collection(COLLECTIONS.paymentRefs),
    paymentEvents: db.collection(COLLECTIONS.paymentEvents),
    voiceCalls: db.collection(COLLECTIONS.voiceCalls),
    voiceNonces: db.collection(COLLECTIONS.voiceNonces),
    pushDevices: db.collection(COLLECTIONS.pushDevices),
    pushEvents: db.collection(COLLECTIONS.pushEvents),
    pushTickets: db.collection(COLLECTIONS.pushTickets),
    platformAdmins: db.collection(COLLECTIONS.platformAdmins),
    accountRequests: db.collection(COLLECTIONS.accountRequests),
    operatorAudit: db.collection(COLLECTIONS.operatorAudit),
    operatorNotifications: db.collection(COLLECTIONS.operatorNotifications),
  };
}

/**
 * SHA-256 hex, used for document ids derived from identifiers that must not appear in ids or logs (phone numbers,
 * provider message ids, which can embed the phone number).
 */
export const sha256 = (value: string): string => createHash("sha256").update(value).digest("hex");

/** Key of a client's conversation: phone number when known, else the WhatsApp business-scoped user id. */
export function conversationKey(phone: string | null, userId: string | null): string | null {
  if (phone) return sha256(`phone:${phone}`);
  if (userId) return sha256(`wauser:${userId}`);
  return null;
}
