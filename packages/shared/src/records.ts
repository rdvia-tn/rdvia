import type { AppointmentStatus, BusinessType, Channel, Language, ReasonCategory, Role } from "./constants.js";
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
 *   waitlist/{e164}                                             (landing page, create only)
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
  createdAt: T;
  updatedAt: T;
}

export interface MemberRecord<T> {
  role: Role;
  email: string | null;
  createdAt: T;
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
  consent: { whatsapp: { granted: boolean; at: T; source: Channel } };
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
  createdBy: { type: "member"; uid: string } | { type: "ai" } | { type: "client" };
  /** Slot lock document ids held while the appointment is active. */
  lockIds: string[];
  createdAt: T;
  updatedAt: T;
}

export interface AuditLogRecord<T> {
  actor: { type: "member"; uid: string } | { type: "ai" } | { type: "system" };
  action: string;
  target: { type: string; id: string };
  correlationId: string;
  at: T;
}
