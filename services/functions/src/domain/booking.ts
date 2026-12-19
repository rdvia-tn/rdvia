import { FieldValue, Timestamp, type DocumentReference } from "firebase-admin/firestore";
import {
  APPOINTMENT_TRANSITIONS,
  depositAmount,
  effectiveSettings,
  needsDepositHold,
  REASON_CATEGORIES,
  type AppointmentRecord,
  type AppointmentStatus,
  type Channel,
  type ClientRecord,
  type Language,
  type ReasonCategory,
} from "@rdvia/shared";
import { checkBooking, getAvailableSlots, localDate, lockIds } from "@rdvia/scheduling";
import { appointmentDetails, audit } from "../audit.js";
import type { DomainCtx } from "../deps.js";
import { DomainError } from "../errors.js";
import { paths, type TenantPaths } from "../paths.js";
import { businessEntitlements } from "./billing.js";
import { cancelReminders, scheduleRemindersSafely } from "./reminders.js";
import { isActive, loadBusiness, loadSchedule, loadService, policyFor } from "./schedule.js";

export interface BookInput {
  serviceId: string;
  staffId: string;
  start: number;
  reasonCategory: string;
  client: { name: string; phone: string; preferredLanguage: Language; consentWhatsapp: boolean };
  channel: Channel;
  createdBy: AppointmentRecord<Timestamp>["createdBy"];
  /** Minimum notice and booking horizon (true for clients and the AI, false for members). */
  applyClientLimits: boolean;
}

export interface Booked {
  appointmentId: string;
  clientId: string;
  start: number;
  end: number;
  status: AppointmentStatus;
  /** Set when the slot is held until a deposit is paid (`pending_deposit`). */
  deposit: { amountMillimes: number; holdUntil: number } | null;
  /** True when an identical booking already existed (agent retry) and was returned instead. */
  existing: boolean;
}

/**
 * Book a slot: business rules from the scheduling engine, then one transaction that checks and creates the slot
 * locks, upserts the client by phone number and creates the appointment (ADR-0006). A booking by the AI for a
 * service with a deposit is `pending_deposit`, held until `holdUntil` (ADR-0010); others are `confirmed`. Reminders
 * are planned once the booking is committed (ADR-0009).
 */
export async function book(ctx: DomainCtx, businessId: string, input: BookInput): Promise<Booked> {
  const p = paths(ctx.db, businessId);
  const business = await loadBusiness(p);
  const categories: readonly string[] = REASON_CATEGORIES[business.type];
  if (!categories.includes(input.reasonCategory)) {
    throw new DomainError("invalid_reason", "Reason category not valid for this business type");
  }

  // A retried agent turn may ask for the same booking again: return it instead of failing on our own locks.
  if (ctx.actor.type === "ai") {
    const same = await findSameBooking(p, input);
    if (same) return same;
  }

  const date = localDate(input.start, business.timezone);
  const [service, schedule] = await Promise.all([loadService(p, input.serviceId), loadSchedule(p, business, date)]);
  const check = checkBooking(schedule, service, policyFor(business, ctx.now(), input.applyClientLimits), {
    staffId: input.staffId,
    start: input.start,
  });
  if (!check.ok) throw new DomainError(check.reason, `Booking rejected: ${check.reason}`);

  const locks = lockIds(input.staffId, check.start, check.blockedUntil);
  const appointmentRef = p.appointments.doc(ctx.newId());
  const now = Timestamp.fromMillis(ctx.now());
  const settings = effectiveSettings(business.settings);
  // Deposits are a plan feature (ADR-0015): on a plan without them, AI bookings are confirmed directly.
  const amount = businessEntitlements(business, ctx.now()).features.deposits
    ? depositAmount(service.record.deposit, service.record.priceMillimes)
    : 0;
  const hold = needsDepositHold(input.createdBy, amount)
    ? { amountMillimes: amount, holdUntil: ctx.now() + settings.depositHoldMin * 60_000 }
    : null;
  const status: AppointmentStatus = hold ? "pending_deposit" : "confirmed";

  const clientId = await ctx.db.runTransaction(async (tx) => {
    // Reads first (Firestore transactions require all reads before writes).
    const lockSnaps = await tx.getAll(...locks.map((id) => p.slotLocks.doc(id)));
    if (lockSnaps.some((s) => s.exists)) throw new DomainError("slot_unavailable", "Slot already taken");
    const existing = await tx.get(p.clients.where("phone", "==", input.client.phone).limit(1));

    // Client: reuse by phone number, else create. Consent changes are recorded with their time and channel.
    let clientRef: DocumentReference | undefined = existing.docs[0]?.ref;
    const consent = { whatsapp: { granted: input.client.consentWhatsapp, at: now, source: input.channel } };
    if (clientRef) {
      const current = existing.docs[0]?.data() as ClientRecord<Timestamp>;
      const consentChanged = current.consent.whatsapp.granted !== input.client.consentWhatsapp;
      tx.update(clientRef, {
        name: input.client.name,
        preferredLanguage: input.client.preferredLanguage,
        ...(consentChanged ? { consent } : {}),
        updatedAt: now,
      });
    } else {
      clientRef = p.clients.doc(ctx.newId());
      const client: ClientRecord<Timestamp> = {
        name: input.client.name,
        phone: input.client.phone,
        preferredLanguage: input.client.preferredLanguage,
        consent,
        createdAt: now,
        updatedAt: now,
      };
      tx.create(clientRef, client);
      audit(ctx, p, tx, "client.create", { type: "client", id: clientRef.id });
    }

    const appointment: AppointmentRecord<Timestamp> = {
      clientId: clientRef.id,
      clientName: input.client.name,
      serviceId: input.serviceId,
      staffId: input.staffId,
      startAt: Timestamp.fromMillis(check.start),
      endAt: Timestamp.fromMillis(check.end),
      blockedUntil: Timestamp.fromMillis(check.blockedUntil),
      status,
      reasonCategory: input.reasonCategory as ReasonCategory,
      channel: input.channel,
      createdBy: input.createdBy,
      lockIds: locks,
      deposit: hold
        ? {
            amountMillimes: hold.amountMillimes,
            holdUntil: Timestamp.fromMillis(hold.holdUntil),
            paymentId: null,
            paidAt: null,
          }
        : null,
      createdAt: now,
      updatedAt: now,
    };
    tx.create(appointmentRef, appointment);
    for (const id of locks) {
      tx.create(p.slotLocks.doc(id), { appointmentId: appointmentRef.id, staffId: input.staffId, createdAt: now });
    }
    audit(
      ctx,
      p,
      tx,
      "appointment.create",
      { type: "appointment", id: appointmentRef.id },
      appointmentDetails(appointment),
    );
    return clientRef.id;
  });

  ctx.log.info("appointment created", {
    appointmentId: appointmentRef.id,
    staffId: input.staffId,
    channel: input.channel,
    locks: locks.length,
    status,
  });
  await scheduleRemindersSafely(ctx, businessId, appointmentRef.id, check.start, settings.reminderOffsetsMin);
  return {
    appointmentId: appointmentRef.id,
    clientId,
    start: check.start,
    end: check.end,
    status,
    deposit: hold,
    existing: false,
  };
}

async function findSameBooking(p: TenantPaths, input: BookInput): Promise<Booked | null> {
  const client = await p.clients.where("phone", "==", input.client.phone).limit(1).get();
  const clientId = client.docs[0]?.id;
  if (!clientId) return null;
  const appts = await p.appointments
    .where("clientId", "==", clientId)
    .where("startAt", "==", Timestamp.fromMillis(input.start))
    .get();
  const same = appts.docs.find((d) => {
    const a = d.data() as AppointmentRecord<Timestamp>;
    return isActive(a.status) && a.serviceId === input.serviceId && a.staffId === input.staffId;
  });
  if (!same) return null;
  const a = same.data() as AppointmentRecord<Timestamp>;
  return {
    appointmentId: same.id,
    clientId,
    start: a.startAt.toMillis(),
    end: a.endAt.toMillis(),
    status: a.status,
    deposit: a.deposit ? { amountMillimes: a.deposit.amountMillimes, holdUntil: a.deposit.holdUntil.toMillis() } : null,
    existing: true,
  };
}

/** Load an appointment, optionally checking it belongs to a client (agent tools act only on the client's own). */
export async function loadAppointment(
  p: TenantPaths,
  appointmentId: string,
  ownerClientId?: string | null,
): Promise<AppointmentRecord<Timestamp>> {
  const snap = await p.appointments.doc(appointmentId).get();
  const appt = snap.data() as AppointmentRecord<Timestamp> | undefined;
  if (!appt || (ownerClientId !== undefined && appt.clientId !== ownerClientId)) {
    throw new DomainError("not_found", "Appointment not found");
  }
  return appt;
}

/**
 * Change an appointment's status (cancel, complete, no-show, confirm). Leaving an active status releases the
 * slot locks in the same transaction and cancels open reminders; completed and no-show update the client's
 * attendance counters.
 */
export async function changeStatus(
  ctx: DomainCtx,
  businessId: string,
  appointmentId: string,
  status: AppointmentStatus,
  ownerClientId?: string | null,
): Promise<void> {
  const p = paths(ctx.db, businessId);
  const ref = p.appointments.doc(appointmentId);
  await ctx.db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const appt = snap.data() as AppointmentRecord<Timestamp> | undefined;
    if (!appt || (ownerClientId !== undefined && appt.clientId !== ownerClientId)) {
      throw new DomainError("not_found", "Appointment not found");
    }
    if (!APPOINTMENT_TRANSITIONS[appt.status].includes(status)) {
      throw new DomainError("invalid_transition", `Cannot change ${appt.status} to ${status}`);
    }
    const counter = status === "no_show" ? "stats.noShows" : status === "completed" ? "stats.completed" : null;
    const clientRef = p.clients.doc(appt.clientId);
    const clientExists = counter ? (await tx.get(clientRef)).exists : false;
    const releases = !isActive(status);
    const now = Timestamp.fromMillis(ctx.now());
    if (releases) for (const id of appt.lockIds) tx.delete(p.slotLocks.doc(id));
    tx.update(ref, {
      status,
      ...(releases ? { lockIds: [] } : {}),
      // A team member confirming a held booking means the deposit was settled outside Rdvia.
      ...(status === "confirmed" && appt.deposit && !appt.deposit.paidAt ? { "deposit.paidAt": now } : {}),
      updatedAt: now,
    });
    if (counter && clientExists) tx.update(clientRef, { [counter]: FieldValue.increment(1), updatedAt: now });
    audit(ctx, p, tx, `appointment.${status}`, { type: "appointment", id: appointmentId }, appointmentDetails(appt));
  });
  if (!isActive(status)) await cancelReminders(ctx, businessId, appointmentId);
}

/**
 * Move an active appointment to a new start (and optionally another staff member). The new slot is checked with
 * the engine (ignoring the appointment itself), then one transaction swaps the slot locks: locks the appointment
 * already holds are kept, new ones must not exist.
 */
export async function reschedule(
  ctx: DomainCtx,
  businessId: string,
  input: {
    appointmentId: string;
    start: number;
    staffId: string | null;
    applyClientLimits: boolean;
    ownerClientId?: string | null;
  },
): Promise<{ start: number; end: number; staffId: string }> {
  const p = paths(ctx.db, businessId);
  const business = await loadBusiness(p);
  const current = await loadAppointment(p, input.appointmentId, input.ownerClientId);
  if (!isActive(current.status)) throw new DomainError("invalid_transition", "Only active appointments can be moved");
  const staffId = input.staffId ?? current.staffId;

  const date = localDate(input.start, business.timezone);
  const [service, schedule] = await Promise.all([
    loadService(p, current.serviceId),
    loadSchedule(p, business, date, input.appointmentId),
  ]);
  const check = checkBooking(schedule, service, policyFor(business, ctx.now(), input.applyClientLimits), {
    staffId,
    start: input.start,
  });
  if (!check.ok) throw new DomainError(check.reason, `Reschedule rejected: ${check.reason}`);
  const next = lockIds(staffId, check.start, check.blockedUntil);
  const ref = p.appointments.doc(input.appointmentId);

  await ctx.db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const appt = snap.data() as AppointmentRecord<Timestamp> | undefined;
    if (!appt || !isActive(appt.status)) throw new DomainError("not_found", "Appointment not found");
    const held = new Set(appt.lockIds);
    const toCreate = next.filter((id) => !held.has(id));
    const snaps = await tx.getAll(...toCreate.map((id) => p.slotLocks.doc(id)));
    if (snaps.some((s) => s.exists)) throw new DomainError("slot_unavailable", "Slot already taken");
    const keep = new Set(next);
    const now = Timestamp.fromMillis(ctx.now());
    for (const id of appt.lockIds) if (!keep.has(id)) tx.delete(p.slotLocks.doc(id));
    for (const id of toCreate) tx.create(p.slotLocks.doc(id), { appointmentId: ref.id, staffId, createdAt: now });
    tx.update(ref, {
      staffId,
      startAt: Timestamp.fromMillis(check.start),
      endAt: Timestamp.fromMillis(check.end),
      blockedUntil: Timestamp.fromMillis(check.blockedUntil),
      lockIds: next,
      updatedAt: now,
    });
    audit(
      ctx,
      p,
      tx,
      "appointment.reschedule",
      { type: "appointment", id: ref.id },
      appointmentDetails({ ...appt, staffId, startAt: Timestamp.fromMillis(check.start) }),
    );
  });
  await scheduleRemindersSafely(
    ctx,
    businessId,
    input.appointmentId,
    check.start,
    effectiveSettings(business.settings).reminderOffsetsMin,
  );
  return { start: check.start, end: check.end, staffId };
}

/** Free slots for a service on a local date (all staff who perform it, or one). */
export async function availableSlots(
  ctx: DomainCtx,
  businessId: string,
  input: { serviceId: string; date: string; staffId: string | null; applyClientLimits: boolean },
): Promise<{ staffId: string; start: number; end: number }[]> {
  const p = paths(ctx.db, businessId);
  const business = await loadBusiness(p);
  const [service, schedule] = await Promise.all([
    loadService(p, input.serviceId),
    loadSchedule(p, business, input.date),
  ]);
  return getAvailableSlots(
    schedule,
    service,
    policyFor(business, ctx.now(), input.applyClientLimits),
    input.date,
    input.staffId ?? undefined,
  );
}
