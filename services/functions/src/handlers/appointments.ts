import { Timestamp, type DocumentSnapshot } from "firebase-admin/firestore";
import {
  ACTIVE_APPOINTMENT_STATUSES,
  APPOINTMENT_TRANSITIONS,
  REASON_CATEGORIES,
  type AppointmentRecord,
  type AppointmentStatus,
  type BusinessRecord,
  type ClientRecord,
  type Command,
  type CommandResults,
  type ExceptionRecord,
  type ReasonCategory,
  type ServiceRecord,
  type StaffRecord,
} from "@rdvia/shared";
import {
  checkBooking,
  dayRange,
  getAvailableSlots,
  localDate,
  lockIds,
  type BookingPolicy,
  type ScheduleContext,
  type ServiceSpec,
} from "@rdvia/scheduling";
import { audit } from "../audit.js";
import { iso } from "../convert.js";
import type { Ctx } from "../deps.js";
import { DomainError } from "../errors.js";
import { paths, type TenantPaths } from "../paths.js";

type Cmd<T extends Command["type"]> = Extract<Command, { type: T }>;
type BusinessDoc = BusinessRecord<Timestamp>;

const DAY = 86_400_000;
const isActive = (s: AppointmentStatus) => (ACTIVE_APPOINTMENT_STATUSES as readonly AppointmentStatus[]).includes(s);

async function loadBusiness(p: TenantPaths): Promise<BusinessDoc> {
  const snap = await p.business.get();
  if (!snap.exists) throw new DomainError("not_found", "Business not found");
  return snap.data() as BusinessDoc;
}

async function loadService(p: TenantPaths, serviceId: string): Promise<ServiceSpec> {
  const snap = await p.services.doc(serviceId).get();
  if (!snap.exists) throw new DomainError("not_found", "Service not found");
  const s = snap.data() as ServiceRecord<Timestamp>;
  return { id: snap.id, durationMin: s.durationMin, bufferMin: s.bufferMin, active: s.active };
}

/**
 * Everything the engine needs for one local date. Bookings starting up to a day earlier are included so an
 * appointment running past midnight still blocks its staff member.
 */
async function loadSchedule(p: TenantPaths, business: BusinessDoc, date: string): Promise<ScheduleContext> {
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
      .map((d) => d.data() as AppointmentRecord<Timestamp>)
      .filter((a) => isActive(a.status))
      .map((a) => ({ staffId: a.staffId, start: a.startAt.toMillis(), end: a.blockedUntil.toMillis() })),
  };
}

function policyFor(ctx: Ctx, business: BusinessDoc): BookingPolicy {
  // Members booking from the dashboard skip minimum notice and the booking horizon (client limits).
  return { ...business.settings, now: ctx.now(), applyClientLimits: false };
}

export async function getAvailability(
  ctx: Ctx,
  cmd: Cmd<"availability.get">,
): Promise<CommandResults["availability.get"]> {
  const p = paths(ctx.db, cmd.businessId);
  const business = await loadBusiness(p);
  const [service, schedule] = await Promise.all([loadService(p, cmd.serviceId), loadSchedule(p, business, cmd.date)]);
  const slots = getAvailableSlots(schedule, service, policyFor(ctx, business), cmd.date, cmd.staffId);
  return { slots: slots.map((s) => ({ staffId: s.staffId, startAt: iso(s.start), endAt: iso(s.end) })) };
}

export async function createAppointment(
  ctx: Ctx,
  cmd: Cmd<"appointment.create">,
): Promise<CommandResults["appointment.create"]> {
  const p = paths(ctx.db, cmd.businessId);
  const business = await loadBusiness(p);
  const categories: readonly string[] = REASON_CATEGORIES[business.type];
  if (!categories.includes(cmd.reasonCategory)) {
    throw new DomainError("invalid_reason", "Reason category not valid for this business type");
  }

  const start = Date.parse(cmd.startAt);
  const date = localDate(start, business.timezone);
  const [service, schedule] = await Promise.all([loadService(p, cmd.serviceId), loadSchedule(p, business, date)]);
  const check = checkBooking(schedule, service, policyFor(ctx, business), { staffId: cmd.staffId, start });
  if (!check.ok) throw new DomainError(check.reason, `Booking rejected: ${check.reason}`);

  const locks = lockIds(cmd.staffId, check.start, check.blockedUntil);
  const appointmentRef = p.appointments.doc(ctx.newId());
  const now = Timestamp.fromMillis(ctx.now());

  const clientId = await ctx.db.runTransaction(async (tx) => {
    // Reads first (Firestore transactions require all reads before writes).
    const lockSnaps = await tx.getAll(...locks.map((id) => p.slotLocks.doc(id)));
    if (lockSnaps.some((s) => s.exists)) throw new DomainError("slot_unavailable", "Slot already taken");
    const existing = await tx.get(p.clients.where("phone", "==", cmd.client.phone).limit(1));

    // Client: reuse by phone number, else create. Consent changes are recorded with their time.
    let clientRef = existing.docs[0]?.ref;
    if (clientRef) {
      const current = existing.docs[0]?.data() as ClientRecord<Timestamp>;
      const consentChanged = current.consent.whatsapp.granted !== cmd.client.consent.whatsapp;
      tx.update(clientRef, {
        name: cmd.client.name,
        preferredLanguage: cmd.client.preferredLanguage,
        ...(consentChanged
          ? { consent: { whatsapp: { granted: cmd.client.consent.whatsapp, at: now, source: "dashboard" } } }
          : {}),
        updatedAt: now,
      });
    } else {
      clientRef = p.clients.doc(ctx.newId());
      const client: ClientRecord<Timestamp> = {
        name: cmd.client.name,
        phone: cmd.client.phone,
        preferredLanguage: cmd.client.preferredLanguage,
        consent: { whatsapp: { granted: cmd.client.consent.whatsapp, at: now, source: "dashboard" } },
        createdAt: now,
        updatedAt: now,
      };
      tx.create(clientRef, client);
      audit(ctx, p, tx, "client.create", { type: "client", id: clientRef.id });
    }

    const appointment: AppointmentRecord<Timestamp> = {
      clientId: clientRef.id,
      clientName: cmd.client.name,
      serviceId: cmd.serviceId,
      staffId: cmd.staffId,
      startAt: Timestamp.fromMillis(check.start),
      endAt: Timestamp.fromMillis(check.end),
      blockedUntil: Timestamp.fromMillis(check.blockedUntil),
      status: "confirmed",
      reasonCategory: cmd.reasonCategory as ReasonCategory,
      channel: "dashboard",
      createdBy: { type: "member", uid: ctx.caller.uid },
      lockIds: locks,
      createdAt: now,
      updatedAt: now,
    };
    tx.create(appointmentRef, appointment);
    for (const id of locks) {
      tx.create(p.slotLocks.doc(id), { appointmentId: appointmentRef.id, staffId: cmd.staffId, createdAt: now });
    }
    audit(ctx, p, tx, "appointment.create", { type: "appointment", id: appointmentRef.id });
    return clientRef.id;
  });

  ctx.log.info("appointment created", { appointmentId: appointmentRef.id, staffId: cmd.staffId, locks: locks.length });
  return { appointmentId: appointmentRef.id, clientId };
}

export async function setAppointmentStatus(ctx: Ctx, cmd: Cmd<"appointment.setStatus">) {
  const p = paths(ctx.db, cmd.businessId);
  const ref = p.appointments.doc(cmd.appointmentId);
  await ctx.db.runTransaction(async (tx) => {
    const snap: DocumentSnapshot = await tx.get(ref);
    if (!snap.exists) throw new DomainError("not_found", "Appointment not found");
    const appt = snap.data() as AppointmentRecord<Timestamp>;
    if (!APPOINTMENT_TRANSITIONS[appt.status].includes(cmd.status)) {
      throw new DomainError("invalid_transition", `Cannot change ${appt.status} to ${cmd.status}`);
    }
    const releases = !isActive(cmd.status);
    if (releases) for (const id of appt.lockIds) tx.delete(p.slotLocks.doc(id));
    tx.update(ref, {
      status: cmd.status,
      ...(releases ? { lockIds: [] } : {}),
      updatedAt: Timestamp.fromMillis(ctx.now()),
    });
    audit(ctx, p, tx, `appointment.${cmd.status}`, { type: "appointment", id: cmd.appointmentId });
  });
  return { ok: true as const };
}
