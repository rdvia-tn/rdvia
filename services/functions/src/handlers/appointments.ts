import type { Command, CommandResults } from "@rdvia/shared";
import { iso } from "../convert.js";
import type { Ctx } from "../deps.js";
import { availableSlots, book, changeStatus } from "../domain/booking.js";

type Cmd<T extends Command["type"]> = Extract<Command, { type: T }>;

// Members booking from the dashboard skip minimum notice and the booking horizon (client limits).

export async function getAvailability(
  ctx: Ctx,
  cmd: Cmd<"availability.get">,
): Promise<CommandResults["availability.get"]> {
  const slots = await availableSlots(ctx, cmd.businessId, {
    serviceId: cmd.serviceId,
    date: cmd.date,
    staffId: cmd.staffId ?? null,
    applyClientLimits: false,
  });
  return { slots: slots.map((s) => ({ staffId: s.staffId, startAt: iso(s.start), endAt: iso(s.end) })) };
}

export async function createAppointment(
  ctx: Ctx,
  cmd: Cmd<"appointment.create">,
): Promise<CommandResults["appointment.create"]> {
  const booked = await book(ctx, cmd.businessId, {
    serviceId: cmd.serviceId,
    staffId: cmd.staffId,
    start: Date.parse(cmd.startAt),
    reasonCategory: cmd.reasonCategory,
    client: {
      name: cmd.client.name,
      phone: cmd.client.phone,
      preferredLanguage: cmd.client.preferredLanguage,
      consentWhatsapp: cmd.client.consent.whatsapp,
    },
    channel: "dashboard",
    createdBy: { type: "member", uid: ctx.caller.uid },
    applyClientLimits: false,
  });
  return { appointmentId: booked.appointmentId, clientId: booked.clientId };
}

export async function setAppointmentStatus(ctx: Ctx, cmd: Cmd<"appointment.setStatus">) {
  await changeStatus(ctx, cmd.businessId, cmd.appointmentId, cmd.status);
  return { ok: true as const };
}
