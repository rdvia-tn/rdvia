import type { Firestore } from "firebase-admin/firestore";
import { COLLECTIONS } from "@rdvia/shared";

/** Typed path helpers: every tenant path starts at businesses/{businessId}. */
export function paths(db: Firestore, businessId: string) {
  const business = db.collection(COLLECTIONS.businesses).doc(businessId);
  return {
    business,
    member: (uid: string) => business.collection(COLLECTIONS.members).doc(uid),
    services: business.collection(COLLECTIONS.services),
    staff: business.collection(COLLECTIONS.staff),
    exceptions: business.collection(COLLECTIONS.exceptions),
    clients: business.collection(COLLECTIONS.clients),
    appointments: business.collection(COLLECTIONS.appointments),
    slotLocks: business.collection(COLLECTIONS.slotLocks),
    auditLog: business.collection(COLLECTIONS.auditLog),
  };
}
export type TenantPaths = ReturnType<typeof paths>;
