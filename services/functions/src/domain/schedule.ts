import { Timestamp } from "firebase-admin/firestore";
import {
  ACTIVE_APPOINTMENT_STATUSES,
  type AppointmentRecord,
  type AppointmentStatus,
  type BusinessRecord,
  type ExceptionRecord,
  type ServiceRecord,
  type StaffRecord,
} from "@rdvia/shared";
import { dayRange, type BookingPolicy, type ScheduleContext, type ServiceSpec } from "@rdvia/scheduling";
import { DomainError } from "../errors.js";
import type { TenantPaths } from "../paths.js";

export type BusinessDoc = BusinessRecord<Timestamp>;

const DAY = 86_400_000;

export const isActive = (s: AppointmentStatus): boolean =>
  (ACTIVE_APPOINTMENT_STATUSES as readonly AppointmentStatus[]).includes(s);

export async function loadBusiness(p: TenantPaths): Promise<BusinessDoc> {
  const snap = await p.business.get();
  if (!snap.exists) throw new DomainError("not_found", "Business not found");
  return snap.data() as BusinessDoc;
}

export async function loadService(
  p: TenantPaths,
  serviceId: string,
): Promise<ServiceSpec & { record: ServiceRecord<Timestamp> }> {
  const snap = await p.services.doc(serviceId).get();
  if (!snap.exists) throw new DomainError("not_found", "Service not found");
  const s = snap.data() as ServiceRecord<Timestamp>;
  return { id: snap.id, durationMin: s.durationMin, bufferMin: s.bufferMin, active: s.active, record: s };
}

/**
 * Everything the engine needs for one local date. Bookings starting up to a day earlier are included so an
 * appointment running past midnight still blocks its staff member. `excludeAppointmentId` leaves out the
 * appointment being moved (it must not block its own new slot).
 */
export async function loadSchedule(
  p: TenantPaths,
  business: BusinessDoc,
  date: string,
  excludeAppointmentId?: string,
): Promise<ScheduleContext> {
  const range = dayRange(date, business.timezone);
  const [staff, exceptions, appointments] = await Promise.all([
    p.staff.get(),
    p.exceptions.get(),
    p.appointments
      .where("startAt", ">=", Timestamp.fromMillis(range.start - DAY))
      .where("startAt", "<", Timestamp.fromMillis(range.end))
      .get(),
  ]);
  return {
    timezone: business.timezone,
    openingHours: business.openingHours,
    exceptions: exceptions.docs.map((d) => d.data() as ExceptionRecord<Timestamp>),
    staff: staff.docs.map((d) => {
      const s = d.data() as StaffRecord<Timestamp>;
      return { id: d.id, serviceIds: s.serviceIds, hours: s.hours, active: s.active };
    }),
    busy: appointments.docs
      .filter((d) => d.id !== excludeAppointmentId)
      .map((d) => d.data() as AppointmentRecord<Timestamp>)
      .filter((a) => isActive(a.status))
      .map((a) => ({ staffId: a.staffId, start: a.startAt.toMillis(), end: a.blockedUntil.toMillis() })),
  };
}

/** Booking policy at `now`. Client channels (WhatsApp) apply minimum notice and the booking horizon. */
export function policyFor(business: BusinessDoc, now: number, applyClientLimits: boolean): BookingPolicy {
  return { ...business.settings, now, applyClientLimits };
}
