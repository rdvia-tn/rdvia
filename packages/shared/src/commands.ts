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

/**
 * Commands accepted by the `api` callable function. Every write to tenant data goes through one of these:
 * the server validates the payload with this schema, checks the caller's role for `businessId`, applies
 * the change and writes an audit log entry. Clients never write tenant documents directly.
 */
const tenant = { businessId: idSchema };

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
]);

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
  "client.export": { client: Record<string, unknown>; appointments: Record<string, unknown>[] };
  "client.delete": { ok: true; appointmentsAnonymised: number };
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
] as const;
export type DomainErrorCode = (typeof DOMAIN_ERROR_CODES)[number];
